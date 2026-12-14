# Local overlay build summary (execute)

- **Not final candidate** / not customer artifact / not pushed.
- Base: `project-lucy:customer-amd64-0.42.0-20261214-7a0a223f` Id=`sha256:93b41943b05d193ae0deb25ea8e8cd613ba20c97ea1d353e3f2cbdd4d249f44d` arch=`amd64/linux`
- Out tag: `project-lucy:hd-1214-candidate-7a0a223f` Id=`sha256:a7b784f1780994fb24f8e2d1f8106aa57533237adfe3b4a1f1a7706099651be8`
- Entrypoint preserved: `["/app/scripts/runtime/docker-init.sh"]`
- User preserved: `10001:10001`
- BUILD_REVISION: `7a0a223f45845a15008970be8b89719db2336d2c-dirty`
- Bind digest: `12cb3544cf4f08f1f27118f4bef02192315093098a8ed73b80f700748e9bbd42`
- Context: `inbox/mj270/candidate/.minimal-context` (bypasses root .dockerignore)
- Runtime start path (unchanged): `/app/scripts/runtime/docker-init.sh`

## One-click rebuild (recompiles latest webui each time)

```bash
bash inbox/mj270/candidate/rebuild-smoke.sh
```
