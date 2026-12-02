package supervisor

import (
	"strings"
	"testing"
)

func filledConfig(t *testing.T) *Config {
	t.Helper()
	cfg := DefaultConfig("/tmp/x/.ktx-ui", "/tmp/x")
	cfg.Child(ChildKtxDaemon).Argv = []string{"ktx", "mcp", "start"}
	cfg.Child(ChildMCPProxy).Argv = []string{"node", "proxy.js"}
	cfg.Child(ChildControl).Argv = []string{"node", "server/index.ts"}
	if err := cfg.Validate(); err != nil {
		t.Fatalf("default+argv config must validate: %v", err)
	}
	return cfg
}

func TestValidateHappyPath(t *testing.T) {
	cfg := filledConfig(t)
	if cfg.Child(ChildKtxDaemon).Restart.RecoveryDeadlineMs != 60000 {
		t.Fatalf("ktx recovery deadline = %d", cfg.Child(ChildKtxDaemon).Restart.RecoveryDeadlineMs)
	}
	if cfg.Child(ChildMCPProxy).Restart.RecoveryDeadlineMs != 15000 {
		t.Fatalf("proxy recovery deadline = %d", cfg.Child(ChildMCPProxy).Restart.RecoveryDeadlineMs)
	}
}

func TestValidateRejectsContractViolations(t *testing.T) {
	cases := map[string]func(*Config) string{
		"missing argv": func(c *Config) string {
			c.Child(ChildKtxDaemon).Argv = nil
			return "argv"
		},
		"unknown probe": func(c *Config) string {
			c.Child(ChildMCPProxy).Probe.Kind = "icmp"
			return "probe"
		},
		"budget on proxy": func(c *Config) string {
			c.Child(ChildMCPProxy).Budget = DefaultBudget()
			return "budget"
		},
		"nice range": func(c *Config) string {
			c.Child(ChildControl).Budget.Nice = 25
			return "nice"
		},
		"rss ladder": func(c *Config) string {
			c.Child(ChildControl).Budget.RSSReplaceMiB = 500
			return "rssPauseMiB"
		},
		"heap conflict": func(c *Config) string {
			c.Child(ChildControl).Argv = []string{"node", "--max-old-space-size=512", "x.js"}
			return "max-old-space-size"
		},
	}
	for name, tweak := range cases {
		cfg := filledConfig(t)
		want := tweak(cfg)
		if err := cfg.Validate(); err == nil || !strings.Contains(err.Error(), want) {
			t.Fatalf("%s: expected %q error, got %v", name, want, err)
		}
	}
}
