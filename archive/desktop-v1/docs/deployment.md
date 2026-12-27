# 静态发布与回退

## 当前站点

[线上入口](https://butiandetang.cloud/foolish-ascendc/) 由已有 Nginx 托管。没有新增常驻进程、Node 服务、端口、反向代理或计划任务。

- 站点路径固定为 `/foolish-ascendc/`，无尾斜线的入口转到规范 URL。HTTP 入口重定向到 HTTPS。
- `/etc/nginx/conf.d/novelai.conf` 的域名 server 块各包含一个路径片段，内容对应 `ops/foolish-ascendc-http.conf` 和 `ops/foolish-ascendc-https.conf`。站点默认代理和其他应用的路径保持原样。
- 发布链接为 `/var/www/foolish-ascendc`，指向 `/var/www/.foolish-ascendc-releases/` 的某个子目录。首次增加路由前的配置备份在 `/var/backups/foolish-ascendc/novelai.conf.pre-20261224-0352`。
- 只有 web 下的静态资源可以发布。原始源码、压缩包、旧版服务、文档与发布工具都在站点之外。web 内的代码片段和 JSON 视为公开数据，加入前应检查发布范围。

## 维护

修改模板或数据无需构建。只在已获授权发布时，才从项目根目录执行 `sudo -n python3 -I ops/release.py`。脚本确认目标链接归属，拒绝符号链接、隐藏文件和非白名单扩展名，先生成新的完整目录，再替换发布链接。它打印新旧目录，保留旧目录。内容更新无需重载 Nginx。

源码片段提取工具使用 `ops/manifests/<id>.json` 记录文件散列和已选范围。以本次材料为例，`python3 ops/evidence.py scatter-reduce` 只从本地固定版本中读取指定行，输出 `web/operators/scatter-reduce/lines.js`。若文件内容变化，应先重新核对引用和事件语义。

如需回退某次静态更新，确认目标为已知的上一版完整目录。在 `/var/www/` 中创建新的临时符号链接，指向该目录，再用原子替换将链接移到 `/var/www/foolish-ascendc`。不要改动其他站点或停止 Nginx。若要撤除路由，仅移除本项目新增的两条 include，检查现有配置后按授权平滑重载。不要用旧的整份配置覆盖后来其他项目的改动。

## 验证范围

本机遵循用户的低资源限制，以少量源码、静态资源和顺序 HTTP 检查为主。不启动开发服务器，不安装依赖，不做本机浏览器、全量测试、打包或性能压测。资源返回 200 只能说明资源可达。实际像素布局、浏览器交互、NPU 正确性和性能需要在合适的独立环境验证。
