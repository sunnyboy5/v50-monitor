# V50 随身 WiFi 监控

中兴 V50 的只读运行监控页面。使用 Node.js 在服务端连接 UFI-TOOLS 和设备官方后台，浏览器通过同域接口获取状态。

## 运行

1. 将 `.env.example` 复制为 `.env`，填写自己的设备地址、设备口令、页面访问口令和会话密钥。
2. 运行 `docker compose up -d --build`。
3. 访问 NAS 的 8090 端口。

本地开发也可将配置保存为 `.env.local` 后运行 `node server.mjs`，默认端口 5400。环境文件不提交到 GitHub。

当前 Dockerfile 使用 NAS 已有的 `1panel/node:25.9.0` 镜像；其他环境可自行选择 Node.js 22 或以上镜像。

## 结构

- `index.html`：前端界面，无需构建工具。
- `assets/`：设备图片。
- `server.mjs`：本地与 Docker HTTP 服务。
- `api/`：会话和设备状态聚合，可兼容 Vercel Functions。

## 接口

| 方法 | 路径 | 功能 |
| --- | --- | --- |
| POST | `/api/login` | 页面口令验证 |
| GET | `/api/session` | 会话检查 |
| POST | `/api/logout` | 清除页面会话 |
| GET | `/api/status` | 登录后读取设备聚合状态 |

设备口令与请求签名留在服务端。设备控制、配置修改和短信发送不在本项目范围内。

`index.html?demo=1` 使用内置演示数据，不代表真实设备状态。

## 上游

依赖设备端安装的 [UFI-TOOLS](https://github.com/kanoqwq/UFI-TOOLS)。本仓库为独立网页监控项目，不是 UFI-TOOLS 的 Android 源码。
