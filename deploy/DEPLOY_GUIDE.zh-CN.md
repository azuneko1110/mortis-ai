# 生产发布手册（中文操作版）

这是 [PRODUCTION_UPDATE.md](PRODUCTION_UPDATE.md) 的操作版：按顺序复制命令即可。原理、安全约束和历史版本说明以英文文档为准。

- **Mac**：`~/repos/mortis-ai` 的本地 checkout，已登录 `gh`。
- **VPS**：`ssh -o StrictHostKeyChecking=yes -o IdentitiesOnly=yes -i ~/.ssh/mortis_hetzner_ed25519 deploy@65.108.80.16`，部署目录 `/opt/mortis-ai/deploy`，Compose 项目 `mortis-ai-production`。
- VPS 上的 `sudo -n` 不会询问密码。每次开始操作前（以及中途隔了较久时）先运行 `sudo -v`。
- **不要**打印、粘贴或 `source` 生产 `.env`；release.json 和备份目录都按私密文件处理。

## 总览

```
                 ┌──────────────────────────────┐
  Mac ① 确认 CI  │ ② 发布镜像 → release.json     │
                 └──────────────┬───────────────┘
                                │ ③ 判断：有没有新的 migration？配置文件有没有变？
                ┌───────────────┴────────────────┐
           没有新 migration                    有新 migration
        A. 普通发布（不停机）            B. 迁移发布（停机 10–20 分钟）
        预检 → --apply                  停服 → 检查点备份 → Mac 演练
                                         → upgrade-schema → 启动新版本
```

两条路线的第 1–3 步完全相同。

---

## 第 1 步：确认要发布的 commit 和 CI（Mac）

```bash
cd ~/repos/mortis-ai && git checkout main && git pull --ff-only && SHA=$(git rev-parse HEAD) && echo "$SHA"
```

```bash
gh run list --commit "$SHA" --json workflowName,event,conclusion --jq '.[] | select(.event=="push") | "\(.workflowName): \(.conclusion)"'
```

必须同时看到 `Build and test: success` 和 `Backend build and test: success`。CI 还在跑或失败就先不要发布。

## 第 2 步：发布镜像并下载 release.json（Mac）

仓库是私有仓库，用的是免费 Actions 额度，**一次发布只触发一次**。

```bash
gh workflow run publish-images.yml --ref main && sleep 5 && gh run list --workflow publish-images.yml --limit 1
```

记下输出里的 run ID，然后等它完成：

```bash
RUN=<run ID>; gh run watch "$RUN" --exit-status
```

下载并核对：

```bash
mkdir -p -m 700 ~/mortis-releases && D=~/mortis-releases/$RUN && gh run download "$RUN" -D "$D" && M=$(find "$D" -name release.json) && echo "$M" && python3 -m json.tool "$M"
```

`commit` 必须等于第 1 步的 `$SHA`，`images.BACKEND` / `images.FRONTEND` 都是 `ghcr.io/azuneko1110/...@sha256:...` 的形式。

## 第 3 步：判断走哪条路线（Mac + VPS）

**先在 VPS 上**查出线上正在运行的 commit：

```bash
sudo -v; d(){ sudo -n -H /usr/bin/docker --host unix:///var/run/docker.sock "$@"; }; c(){ d compose -p mortis-ai-production --env-file /opt/mortis-ai/deploy/.env -f /opt/mortis-ai/deploy/compose.yaml "$@"; }; for s in backend frontend; do echo "$s $(d inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$(c ps -q $s)")"; done
```

```bash
c exec -T postgres sh -ec 'psql -XAt -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT max(version::int) FROM flyway_schema_history WHERE success AND version IS NOT NULL"'
```

**回到 Mac**，把线上的 backend commit 填进 `LIVE`：

```bash
LIVE=<线上 backend commit>; git fetch -q && git diff --name-status "$LIVE" "$SHA" -- backend/src/main/resources/db/migration
```

```bash
git diff --stat "$LIVE" "$SHA" -- deploy/compose.yaml deploy/Caddyfile deploy/scripts/deploy-release.py deploy/backup
```

| 结果 | 含义 |
|---|---|
| 第一条**没有输出** | 没有新 migration → 走 **A. 普通发布** |
| 第一条列出新的 `V<n>__*.sql` | 有新 migration → 走 **B. 迁移发布**。同时读一下 PRODUCTION_UPDATE.md 里关于这个版本的说明 |
| 第二条显示 `deploy-release.py` 有变化 | 先做 [安装或更新发布工具](#附安装或更新发布工具) |
| 第二条显示 `compose.yaml` 或 `Caddyfile` 有变化 | 先做 [同步 compose.yaml / Caddyfile](#附同步-composeyaml--caddyfile) |
| 第二条显示 `deploy/backup/` 有变化 | 发布完成后按 [backup/README.md](backup/README.md) 重新安装备份脚本，并做一次 Mac 演练 |

### 把 release.json 传到 VPS（Mac）

文件名带上 commit 前缀，方便以后回查：

```bash
scp -o IdentitiesOnly=yes -i ~/.ssh/mortis_hetzner_ed25519 "$M" "deploy@65.108.80.16:/home/deploy/releases/${SHA:0:7}.json"
```

### 在 VPS 上准备变量和镜像（两条路线都要做）

以下命令都在**同一个 VPS 终端**里运行。如果中途重新登录过，就把这一段重新运行一遍。

```bash
sudo -v; cd /opt/mortis-ai/deploy && umask 077 && set -o pipefail
```

```bash
d(){ sudo -n -H /usr/bin/docker --host unix:///var/run/docker.sock "$@"; }; c(){ d compose -p mortis-ai-production --env-file /opt/mortis-ai/deploy/.env -f /opt/mortis-ai/deploy/compose.yaml "$@"; }
```

```bash
MANIFEST=/home/deploy/releases/<7 位 commit>.json; chmod 600 "$MANIFEST"; RELEASE_TOOL=$(ls -dt /home/deploy/release-tool-*/deploy-release.py | head -1); echo "$RELEASE_TOOL"
```

这条命令选的是**最近安装**的那份工具（按文件时间排序；目录名是 commit 哈希，字母顺序和新旧无关）。再核对它和要发布的版本是否一致：

```bash
sha256sum "$RELEASE_TOOL"
```

在 Mac 上算出应有的哈希：

```bash
git show "$SHA:deploy/scripts/deploy-release.py" | shasum -a 256
```

两个哈希不同，就先做 [安装或更新发布工具](#附安装或更新发布工具)。

预检要求镜像已经在本机，所以先拉取：

```bash
be=$(python3 -I -c 'import json,sys;print(json.load(open(sys.argv[1]))["images"]["BACKEND"])' "$MANIFEST"); fe=$(python3 -I -c 'import json,sys;print(json.load(open(sys.argv[1]))["images"]["FRONTEND"])' "$MANIFEST"); d pull "$be" && d pull "$fe"
```

---

## A. 普通发布（没有新 migration）

整个过程不需要停机。backend 重启时，正在生成中的回复可能会中断，前端也可能短暂不可用。

**A1. 预检**（只做检查，不改任何东西）：

```bash
python3 -I "$RELEASE_TOOL" --manifest "$MANIFEST"
```

应该看到 `Verified application changes: backend, frontend`。如果只改了前端，就只列出 frontend。

**A2. 正式发布**：

```bash
python3 -I "$RELEASE_TOOL" --manifest "$MANIFEST" --apply
```

最后一行应该是 `Healthy application pair verified; release record: <ID>`。**把这个 ID 记下来**，回滚时要用。

**A3. 浏览器检查**：打开 https://mortisai.app ，确认能登录、已有对话都在、头像和聊天图片能正常显示。

### 如果预检报错

| 报错 | 处理 |
|---|---|
| `inspect cached backend image: exit 1` | 镜像还没拉取，回去运行上面的 `d pull` |
| `schema` 相关的报错 | 新版本带了 migration，改走 **B** |
| `Unreviewed production compose.yaml` / `Caddyfile` | 先按第 3 步核对 `$RELEASE_TOOL` 的哈希，选中旧工具也会报这个错。工具没问题，再做 [同步 compose.yaml / Caddyfile](#附同步-composeyaml--caddyfile) |
| 其它错误 | 停下来。不要为了让预检通过而修改权限或配置 |

### 回滚（只适用于普通发布）

```bash
python3 -I "$RELEASE_TOOL" --rollback <release record ID>
```

```bash
python3 -I "$RELEASE_TOOL" --rollback <release record ID> --apply
```

带 migration 的发布**不能**这样回滚，因为数据库不会降级。

---

## B. 迁移发布（有新 migration）

自动模式 `--with-migrations --apply` 需要一台恢复 VM，但目前没有，所以走下面的**手动流程**。原则是：**备份在 Mac 上验证通过之前，不执行迁移。**

- 维护窗口**避开每天的备份时间**：03:00–03:45 UTC，也就是北京时间 11:00–11:45。
- 停机时间大约 10–20 分钟，其中大部分用在 Mac 演练上。

### B0. 预检，看迁移计划（不停服）

```bash
python3 -I "$RELEASE_TOOL" --manifest "$MANIFEST" --with-migrations
```

它会打印 `V<现在> → V<目标>` 和待执行的 SQL，请核对一遍。之后停在恢复 VM 的检查（`Release stopped: ...`），这是**预期的**，因为我们没有恢复 VM。

### B1. 准备候选 .env（不停服）

候选文件只改两行镜像引用，其它内容和现在的 `.env` 完全一样：

```bash
ck=$(mktemp -d "$HOME/mortis-checkpoint.XXXXXXXX") && cand=$(mktemp /opt/mortis-ai/deploy/.env.candidate.XXXXXXXX) && cp --preserve=mode,ownership .env "$cand" && sed -i "s|^BACKEND_IMAGE=.*|BACKEND_IMAGE=$be|; s|^FRONTEND_IMAGE=.*|FRONTEND_IMAGE=$fe|" "$cand" && echo "ck=$ck cand=$cand" && diff .env "$cand"
```

`diff` 应该**只**显示 `BACKEND_IMAGE` 和 `FRONTEND_IMAGE` 两行的变化。如果还有其它行变化，就停下来。

```bash
cp .env compose.yaml Caddyfile "$ck/" && grep -E '^(BACKEND|FRONTEND)_IMAGE=' .env > "$ck/previous-images.txt"
```

```bash
v(){ d compose -p mortis-ai-production --env-file "$cand" -f /opt/mortis-ai/deploy/compose.yaml "$@"; }; v --profile maintenance config --images
```

backend 应该出现两次（backend 和 installer 共用），并且是新的 digest；frontend 也是新的 digest；caddy 和 pgvector 保持不变。

### B2. 停服（⚠️ 从这里开始 mortisai.app 不可用；ferretgallery 不受影响）

```bash
sudo -v && c stop frontend backend && c ps --all --format '{{.Service}} {{.State}}'
```

backend 和 frontend 应该是 `exited`，postgres 和 caddy 仍然是 `running`。

确认没有其它客户端连着数据库，结果应为 `0`：

```bash
c exec -T postgres sh -ec 'psql -XAt -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND backend_type='client backend' AND pid<>pg_backend_pid();
SQL
```

### B3. 检查点备份（VPS）

```bash
/usr/local/bin/mortis-backup checkpoint; echo "exit=$?"; cat /var/lib/mortis-backup/last-checkpoint.json
```

成功时会输出 `checkpoint_complete`，`last-checkpoint.json` 里有 `snapshot_id`（本地）和 `offsite_snapshot_id`（R2）。这份快照同时保存在本地和 R2，带 `migration-checkpoint` 标签，**不会被自动清理**。

如果这一步失败，服务保持停止，先把输出发给别人或 Claude 排查。实在急的话，可以退回 PRODUCTION_UPDATE.md 里手动 `pg_dump` 加 `portraits.tar` 的做法。

### B4. 在 Mac 上恢复演练这份检查点

演练脚本会检查数据库正好是某个 schema 版本，所以要用**和线上旧版本对应的** `restore-test.py`。做法是用线上那个 commit（第 3 步查到的 `LIVE`）单独建一个 worktree。

注意：如果 `LIVE` 是 `7f6c4eb`，它还没有 `--mac-docker-desktop` 选项，这时改用 `fbb751a`。两者都对应 V26。

```bash
cd ~/repos/mortis-ai && git worktree add --detach /tmp/mortis-restore-tool "$LIVE" && grep -n "^SCHEMA_VERSION" /tmp/mortis-restore-tool/deploy/backup/restore-test.py
```

`SCHEMA_VERSION` 应该等于线上**迁移前**的版本。

先确认 Docker Desktop 已经在运行，然后在同一个 Mac 终端里依次运行：

```bash
umask 077 && set -a && . ~/.config/mortis/r2-readonly.env && set +a && export AWS_DEFAULT_REGION=auto RESTIC_PASSWORD_FILE=~/.config/mortis/restic-password && restic --no-lock snapshots --tag migration-checkpoint
```

```bash
SNAPSHOT=<last-checkpoint.json 里的 offsite_snapshot_id>; DRILL=$(mktemp -d ~/mortis-drill.XXXXXXXX); restic --no-lock dump "$SNAPSHOT" /var/lib/mortis-backup/work/bundle.tar > "$DRILL/bundle.tar" && tar -xOf "$DRILL/bundle.tar" metadata.json | python3 -c 'import json,sys; print(json.load(sys.stdin)["services"]["postgres"]["repository_digests"])'
```

```bash
RESTORE_PG_IMAGE='pgvector/pgvector@sha256:<上一条打印的 digest>'; docker pull "$RESTORE_PG_IMAGE" && python3 -I /tmp/mortis-restore-tool/deploy/backup/restore-test.py --mac-docker-desktop --bundle "$DRILL/bundle.tar" --output "$DRILL/extracted" --postgres-image "$RESTORE_PG_IMAGE" --confirm-isolated-host "$(hostname)"; echo "exit=$?"; cat "$DRILL/extracted/restore-report.json"
```

必须看到 `Isolated restore passed` 和 `exit=0`。**演练不通过就不要继续**：服务保持停止，先查明原因。

演练通过后清理：

```bash
rm -rf "$DRILL" && git -C ~/repos/mortis-ai worktree remove /tmp/mortis-restore-tool
```

### B5. 执行迁移（VPS，服务仍然停止）

```bash
installer(){ v --profile maintenance run --rm -T --no-deps --pull never installer "$@" --confirm-database=postgres:5432/mortis_ai_production; }
```

```bash
sudo -v && installer --installation-command=upgrade-schema --acknowledge-backup=true
```

```bash
installer --installation-command=verify-release-schema
```

两条都应该输出 `... succeeded. State: COMPLETE.`。

**任何一条失败都要停下来：不要启动服务，也不要重试。** 先查看 `flyway_schema_history` 的状态（命令见第 3 步），再决定如何修复，或者是否从 B3 的检查点恢复。

### B6. 切换到新版本并启动

```bash
cmp .env "$ck/.env" && test "$(stat -c '%U:%G:%a' "$cand")" = "$(stat -c '%U:%G:%a' .env)" && mv -T "$cand" .env && echo SWITCHED
```

```bash
c up -d --no-deps --no-build --pull never --wait --wait-timeout 180 backend && c up -d --no-deps --no-build --pull never --wait --wait-timeout 180 frontend
```

```bash
python3 -I "$RELEASE_TOOL" --manifest "$MANIFEST" --expect-noop
```

最后一条应该输出 `Verified application changes: none`，说明线上运行的正是 release.json 里的这一对镜像，HTTPS 也正常。

### B7. 收尾

1. 浏览器检查 https://mortisai.app ：能登录，已有对话、头像和聊天图片都正常。顺便打开 ferretgallery 看一眼。
2. 立刻做一次新版本的备份，并用**新版本**（main）的 `restore-test.py` 再演练一次：

   ```bash
   sudo systemctl start mortis-backup.service; sudo systemctl show mortis-backup.service -p Result; cat /var/lib/mortis-backup/last-success.json
   ```

   演练步骤和 B4 相同，只有两处不同：快照 ID 换成 `last-success.json` 里的 `offsite_snapshot_id`，演练脚本直接用 `~/repos/mortis-ai/deploy/backup/restore-test.py`。
3. VPS 上的 `$ck` 目录（里面有 `.env`）保留一周，确认没问题后删除。检查点快照不会被自动清理，以后需要时再手动 `restic forget`。

---

## 附：安装或更新发布工具

只有 `deploy/scripts/deploy-release.py` 有变化时才需要。每个版本装进一个**新目录**，不要覆盖旧的。

**Mac**：算出要安装的版本的哈希，记下来：

```bash
cd ~/repos/mortis-ai && REV=$(git rev-parse --short "$SHA") && git show "$SHA:deploy/scripts/deploy-release.py" > /tmp/deploy-release.py && shasum -a 256 /tmp/deploy-release.py && scp -o IdentitiesOnly=yes -i ~/.ssh/mortis_hetzner_ed25519 /tmp/deploy-release.py "deploy@65.108.80.16:/home/deploy/deploy-release-$REV.py" && rm /tmp/deploy-release.py && echo "$REV"
```

**VPS**：把 `<REV>` 和 `<哈希>` 换成上面打印出来的值：

```bash
REV=<REV>; EXPECTED_TOOL_SHA256=<哈希>; install -d -m 0700 "/home/deploy/release-tool-$REV" && install -m 0400 "/home/deploy/deploy-release-$REV.py" "/home/deploy/release-tool-$REV/deploy-release.py" && rm "/home/deploy/deploy-release-$REV.py" && RELEASE_TOOL=/home/deploy/release-tool-$REV/deploy-release.py && test "$(stat -c '%U:%a' "$RELEASE_TOOL")" = deploy:400 && printf '%s  %s\n' "$EXPECTED_TOOL_SHA256" "$RELEASE_TOOL" | sha256sum --check --strict
```

## 附：同步 compose.yaml / Caddyfile

发布工具锁定了这两个文件的哈希。仓库里的版本一旦变化，就要先把它们装到服务器上，再用**当前**的镜像重建受影响的服务，然后才能发布新镜像。

- 这一步和发布本身分开做；
- 最好先在 PR 里看清楚改了什么；
- `Caddyfile` 同时服务 ferretgallery，改它要格外小心。

**Mac**：

```bash
scp -o IdentitiesOnly=yes -i ~/.ssh/mortis_hetzner_ed25519 ~/repos/mortis-ai/deploy/compose.yaml ~/repos/mortis-ai/deploy/Caddyfile deploy@65.108.80.16:/home/deploy/
```

**VPS**：先备份旧文件，再安装新文件：

```bash
sudo -v && cd /opt/mortis-ai/deploy && ts=$(date -u +%Y%m%dT%H%M%SZ) && cp -p compose.yaml "/home/deploy/compose.yaml.$ts.bak" && cp -p Caddyfile "/home/deploy/Caddyfile.$ts.bak" && ls -l compose.yaml Caddyfile
```

Caddyfile 是以单个文件 bind mount 进 caddy 容器的。如果换成新文件（新的 inode），容器里看到的仍然是旧文件。所以要用 `cp` **原地覆盖**内容，这样 inode、权限和属主都保持不变：

```bash
cp /home/deploy/compose.yaml compose.yaml && cp /home/deploy/Caddyfile Caddyfile && rm /home/deploy/compose.yaml /home/deploy/Caddyfile && sha256sum compose.yaml Caddyfile && ls -l compose.yaml Caddyfile
```

上面的哈希应该和新版 `deploy-release.py` 里锁定的值一致。在 Mac 上可以这样查：

```bash
grep -n -A3 "file_pins = " ~/repos/mortis-ai/deploy/scripts/deploy-release.py
```

然后用当前镜像让新配置生效。

如果 `compose.yaml` 改了，就重建配置有变化的服务，比如 backend。Compose 只会重建配置真正变了的服务：

```bash
c up -d --no-deps --no-build --pull never --wait --wait-timeout 180 backend
```

如果 `Caddyfile` 改了，先校验再热加载。热加载不会中断 mortisai.app 和 ferretgallery：

```bash
c exec -T caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile && c exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
```

校验失败时，用备份文件原地恢复：`cp /home/deploy/Caddyfile.<ts>.bak Caddyfile`。

最后用**当前**线上的 release.json 确认一切一致：

```bash
python3 -I "$RELEASE_TOOL" --manifest <当前线上那份 release.json> --expect-noop
```

## 附：管理朋友的账号

不需要停服，在 VPS 上运行。第一条里的 `d`、`c` 见第 3 步：

```bash
account(){ c --profile maintenance run --rm --no-deps --pull never installer --installation-command="$1" --confirm-database=postgres:5432/mortis_ai_production --acknowledge-backup=true; }
```

```bash
sudo -v && account create-member
```

按提示输入邮箱、昵称和初始密码（15–1024 个字符，不会显示）。把初始密码私下发给对方，让对方登录后在“设置 → 修改密码”里改掉。

其它命令用法相同，把 `create-member` 换成：

- `reset-password`：重置密码，对任何账号都有效，包括你自己的；
- `disable-member`：停用账号并让它退出登录，数据保留；
- `enable-member`：恢复已停用的账号。

每个朋友账号每天最多请求 100 次回复，UTC 0 点（北京时间 8:00）重置，重试也算一次。要调整就改 `.env` 里的 `MEMBER_DAILY_MESSAGES`，再运行 `c up -d --no-deps --no-build --pull never --wait --wait-timeout 180 backend`。这个上限只管聊天回复，不含语义记忆、摘要和状态评估的调用。

### 开放游客访问

默认关闭。打开后，未登录的人可以查看所有已发布的角色（包括系统提示词和已启用的设定）并与之对话，所以请先通知已发布角色的朋友。

在 `.env` 里设置，然后用上面的 `c up` 命令重建 backend：

- `GUEST_ACCESS_ENABLED=true`：打开；改回 `false` 即关闭；
- `GUEST_DAILY_MESSAGES`：每个游客每天的回复次数，默认 10；
- `GUEST_NETWORK_DAILY_MESSAGES`：同一网络地址每天的回复次数，默认 30；
- `GUEST_TOTAL_DAILY_MESSAGES`：所有游客每天合计的回复次数，默认 300，用来控制费用。

游客 30 天未使用，其角色和对话会被自动删除。

## 附：常用检查

```bash
c ps --all --format '{{.Service}} {{.State}} {{.Status}}'
```

```bash
sudo systemctl list-timers mortis-backup.timer; cat /var/lib/mortis-backup/last-success.json
```

```bash
ls -t /opt/mortis-ai/deploy/.releases/ | head -5
```

最后这条列出最近的发布记录，文件名就是 release record ID。
