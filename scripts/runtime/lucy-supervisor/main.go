// lucy-supervisor is the Lucy single-container PID 1 supervisor.
//
// It independently owns the three named children ktx-daemon,
// lucy-mcp-proxy and lucy-control-plane, enforces the control-plane Linux
// resource budget and preserves the ktx-reload / drain file channels.
// See README.md for the full contract.
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"

	"lucy-supervisor/supervisor"
)

const usage = `lucy-supervisor - Lucy single-container PID 1 supervisor (REQ-0171 T04)

Usage:
  lucy-supervisor [run flags]            run as PID 1 supervisor (default)
  lucy-supervisor -check                 validate config + environment, print the plan, exit
  lucy-supervisor -print-default-config  print the default JSON config
  lucy-supervisor launch --cpu N --nice M -- argv...   (internal) launch-time budget re-exec

Run flags:
  -config <file>                    JSON config file; flags below override it
  -ipc-dir <dir>                    contract file dir (default $KTX_PROJECT_ROOT/.ktx-ui or ./.ktx-ui)
  -state-dir <dir>                  persisted supervisor state (default <ipc-dir>/supervisor)
  -ktx-yaml <file>                  ktx.yaml path for reload digests (default <projectRoot>/ktx.yaml)
  -ktx-daemon-argv '<json array>'        argv for ktx-daemon (required unless -config)
  -lucy-mcp-proxy-argv '<json array>'    argv for lucy-mcp-proxy (required unless -config)
  -lucy-control-plane-argv '<json array>' argv for lucy-control-plane (required unless -config)
  -control-plane-cpu <n>            allowed logical CPU for the control-plane subtree (-1 = last allowed)
  -control-plane-nice <n>           niceness (default 10)
  -v8-old-space-mib <n>             enforced --max-old-space-size (default 384)
  -rss-pause-mib <n>                process-tree RSS admission-pause threshold (default 576)
  -rss-replace-mib <n>              process-tree RSS replace threshold (default 640)
  -cgroup-dir <dir>                 cgroup evidence root (default /sys/fs/cgroup; empty disables)
  -proc-root <dir>                  procfs root (default /proc; test override)
`

func main() {
	os.Exit(realMain(os.Args[1:]))
}

func realMain(args []string) int {
	// Internal re-exec launcher: applies affinity + nice then execs argv.
	if len(args) > 0 && args[0] == "launch" {
		return runLauncher(args[1:])
	}

	fs := flag.NewFlagSet("lucy-supervisor", flag.ContinueOnError)
	fs.Usage = func() { fmt.Fprint(fs.Output(), usage) }
	configPath := fs.String("config", "", "JSON config file")
	checkOnly := fs.Bool("check", false, "validate config and environment, print plan JSON, exit")
	printDefault := fs.Bool("print-default-config", false, "print default config JSON and exit")
	ipcDir := fs.String("ipc-dir", "", "contract file directory")
	stateDir := fs.String("state-dir", "", "persisted state directory")
	ktxYAML := fs.String("ktx-yaml", "", "ktx.yaml path for reload digests")
	ktxArgv := fs.String("ktx-daemon-argv", "", "JSON argv array for ktx-daemon")
	proxyArgv := fs.String("lucy-mcp-proxy-argv", "", "JSON argv array for lucy-mcp-proxy")
	controlArgv := fs.String("lucy-control-plane-argv", "", "JSON argv array for lucy-control-plane")
	cpCPU := fs.Int("control-plane-cpu", -99, "override control-plane cpu (-1 auto)")
	cpNice := fs.Int("control-plane-nice", -1, "override control-plane nice")
	v8MiB := fs.Int("v8-old-space-mib", 0, "override V8 old-gen MiB (0 keep)")
	pauseMiB := fs.Int64("rss-pause-mib", 0, "override RSS admission-pause MiB (0 keep)")
	replaceMiB := fs.Int64("rss-replace-mib", 0, "override RSS replace MiB (0 keep)")
	cgroupDir := fs.String("cgroup-dir", "", "override cgroup evidence root (empty keeps default)")
	procRoot := fs.String("proc-root", "", "procfs root (test override)")
	if err := fs.Parse(args); err != nil {
		return 2
	}

	projectRoot := os.Getenv("KTX_PROJECT_ROOT")
	defaultIpc := ""
	if projectRoot != "" {
		defaultIpc = filepath.Join(projectRoot, ".ktx-ui")
	}
	cfg := supervisor.DefaultConfig(defaultIpc, projectRoot)
	if *printDefault {
		return printJSON(cfg)
	}
	if *configPath != "" {
		raw, err := os.ReadFile(*configPath)
		if err != nil {
			fmt.Fprintf(os.Stderr, "[lucy-supervisor] read config: %v\n", err)
			return 2
		}
		if err := json.Unmarshal(raw, cfg); err != nil {
			fmt.Fprintf(os.Stderr, "[lucy-supervisor] parse config: %v\n", err)
			return 2
		}
	}
	if *ipcDir != "" {
		cfg.IpcDir = *ipcDir
	}
	if *stateDir != "" {
		cfg.StateDir = *stateDir
	} else if *ipcDir != "" {
		cfg.StateDir = filepath.Join(*ipcDir, "supervisor")
	}
	if *ktxYAML != "" {
		cfg.KtxYAMLPath = *ktxYAML
	}
	if *cgroupDir != "" {
		cfg.CgroupDir = *cgroupDir
	}
	if *procRoot != "" {
		cfg.ProcRoot = *procRoot
	}
	setArgv := func(name, raw string) error {
		if raw == "" {
			return nil
		}
		var argv []string
		if err := json.Unmarshal([]byte(raw), &argv); err != nil {
			return fmt.Errorf("%s: argv must be a JSON array of strings: %w", name, err)
		}
		ch := cfg.Child(name)
		if ch == nil {
			return fmt.Errorf("unknown child %q", name)
		}
		ch.Argv = argv
		return nil
	}
	for _, pair := range [][2]string{
		{supervisor.ChildKtxDaemon, *ktxArgv},
		{supervisor.ChildMCPProxy, *proxyArgv},
		{supervisor.ChildControl, *controlArgv},
	} {
		if err := setArgv(pair[0], pair[1]); err != nil {
			fmt.Fprintf(os.Stderr, "[lucy-supervisor] %v\n", err)
			return 2
		}
	}
	if ch := cfg.Child(supervisor.ChildControl); ch.Budget != nil {
		if *cpCPU != -99 {
			ch.Budget.CPU = *cpCPU
		}
		if *cpNice >= 0 {
			ch.Budget.Nice = *cpNice
		}
		if *v8MiB > 0 {
			ch.Budget.V8OldSpaceMiB = *v8MiB
		}
		if *pauseMiB > 0 {
			ch.Budget.RSSPauseMiB = *pauseMiB
		}
		if *replaceMiB > 0 {
			ch.Budget.RSSReplaceMiB = *replaceMiB
		}
	}
	// Env port override parity with docker-entrypoint.sh.
	applyEnvProbeDefaults(cfg)

	if err := cfg.Validate(); err != nil {
		fmt.Fprintf(os.Stderr, "[lucy-supervisor] invalid configuration: %v\n", err)
		return 2
	}
	if *checkOnly {
		return printJSON(map[string]any{
			"ok": true, "config": cfg, "procRoot": cfg.ProcRoot,
		})
	}

	sv, err := supervisor.New(cfg)
	if err != nil {
		fmt.Fprintf(os.Stderr, "[lucy-supervisor] %v\n", err)
		return 1
	}
	return sv.Run()
}

// runLauncher implements `lucy-supervisor launch --cpu N --nice M -- argv...`.
func runLauncher(args []string) int {
	fs := flag.NewFlagSet("launch", flag.ContinueOnError)
	cpu := fs.Int("cpu", -1, "single allowed logical CPU")
	nice := fs.Int("nice", 0, "niceness 0..19")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	argv := fs.Args()
	if len(argv) > 0 && argv[0] == "--" {
		argv = argv[1:]
	}
	if len(argv) == 0 {
		fmt.Fprintln(os.Stderr, "[lucy-supervisor] launch: missing -- argv")
		return 2
	}
	if err := supervisor.LaunchAndExec(*cpu, *nice, argv, os.Environ()); err != nil {
		fmt.Fprintf(os.Stderr, "[lucy-supervisor] %v\n", err)
		return 127
	}
	return 0 // unreachable
}

// applyEnvProbeDefaults mirrors docker-entrypoint.sh port conventions.
func applyEnvProbeDefaults(cfg *supervisor.Config) {
	envHostPort := func(hostKey, portKey, defHost, defPort string) string {
		host := os.Getenv(hostKey)
		if host == "" {
			host = defHost
		}
		port := os.Getenv(portKey)
		if port == "" {
			port = defPort
		}
		return host + ":" + port
	}
	if ch := cfg.Child(supervisor.ChildKtxDaemon); ch != nil {
		ch.Probe.Address = envHostPort("KTX_MCP_HOST", "KTX_MCP_PORT", "127.0.0.1", "7878")
	}
	splitTest := os.Getenv("LUCY_SPLIT_READONLY_TEST") == "1"
	if ch := cfg.Child(supervisor.ChildMCPProxy); ch != nil {
		ch.Probe.Address = envHostPort("LUCY_PROXY_HOST", "LUCY_PROXY_PORT", "127.0.0.1", "7879")
		if splitTest {
			ch.Probe.Kind = supervisor.ProbeHTTP
			port := os.Getenv("LUCY_PROXY_PORT")
			if port == "" {
				port = "7879"
			}
			ch.Probe.URL = "http://127.0.0.1:" + port + "/livez"
			ch.Probe.ExpectStatus = 200
		}
	}
	if ch := cfg.Child(supervisor.ChildControl); ch != nil {
		host := os.Getenv("LUCY_WEBUI_HOST")
		if host == "" || host == "0.0.0.0" || host == "::" {
			host = "127.0.0.1"
		}
		port := os.Getenv("LUCY_WEBUI_PORT")
		if port == "" {
			port = "5174"
		}
		ch.Probe.URL = "http://" + host + ":" + port + "/api/health"
		if splitTest {
			ch.Probe.URL = "http://127.0.0.1:" + port + "/api/livez"
		}
	}
}

func printJSON(v any) int {
	raw, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		fmt.Fprintf(os.Stderr, "[lucy-supervisor] %v\n", err)
		return 2
	}
	fmt.Println(string(raw))
	return 0
}
