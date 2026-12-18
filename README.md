# OpenShell v2

![OpenShell v2 — SSH / SFTP desktop workbench](docs/branding/readme-banner.svg)

<p align="center">
  <a href="#核心特性">核心特性</a> · <a href="#常用快捷键">常用快捷键</a> · <a href="#开发与构建">开发与构建</a> · <a href="https://github.com/brownjasen/OpenShell/releases">Releases</a>
</p>

基于 **Go + Wails v2 + React + TypeScript + xterm.js** 构建的现代轻量 SSH / SFTP 桌面工作台。  
编译为**单个免安装 Windows 可执行文件（`OpenShell.exe`）**，无需安装 Java / JRE 或额外运行库目录，双击即开。

> 旧版 Java Swing 代码已归档至 Git 标签 `v1.0.0-java` 与分支 `legacy-java`。

---

## 核心特性

- **点开即用单文件分发**：基于 Windows 系统自带 WebView2 + 原生 Go 后端，构建产物仅一个 `OpenShell.exe`。
- **兼容 v1 配置**：无缝读取旧版 `%USERPROFILE%\.openshell\hosts.json` 与 `known_hosts`（首次连接未知主机仍会弹窗核对 SHA256 指纹，主机密钥变更严格拦截）。
- **多会话标签与快速连接**：
  - 自定义无边框一体标签栏，支持多标签并行会话与快速切换（不销毁后台终端实例）。
  - 欢迎页支持 `user@host:port` 一行快速连接及最近使用主机卡片。
- **xterm.js 现代终端**：
  - WebGL 加速渲染（不可用时自动回退）、真彩色与自适应 PTY 窗口大小。
  - 支持 `Ctrl+Shift+C / Ctrl+Shift+V` 复制粘贴、可选“选中即复制 / 右键快速复制粘贴”、`Ctrl+Shift+F` 终端输出搜索、断线一键重连。
- **一体化 SFTP 文件管理与独立传输队列**：
  - 面包屑路径栏（点击空白处可手动输入路径跳转）、排序、过滤、隐藏文件开关、新建目录、重命名、递归删除。
  - 支持**直接将本地文件/文件夹拖入窗口**上传到当前远端目录（保留目录结构）。
  - 独立 SFTP 通道处理文件上传/下载，不阻塞目录浏览；支持实时进度、速度与取消任务。
  - 内置 UTF-8 远程文本在线编辑器（`Ctrl+S` 同目录临时文件原子替换保存）。
  - 支持 OSC 7 终端当前目录识别与“跟随终端 / 终端 cd”联动。
- **轻量实时监控条**：在终端上方以紧凑条形展示 CPU、内存、根分区、网卡实时上下行速率与系统运行时间，支持一键折叠暂停采样。

---

## 常用快捷键

| 位置 | 快捷键 | 功能 |
| :--- | :--- | :--- |
| 全局 | `Ctrl+B` | 收起 / 展开左侧主机列表 |
| 终端 | `Ctrl+Shift+C` / `Ctrl+Shift+V` | 复制选区 / 粘贴文本 |
| 终端 | `Ctrl+Shift+F` | 打开 / 定位终端输出搜索 |
| 在线编辑器 | `Ctrl+S` | 保存修改到远端文件 |

---

## 开发与构建

### 环境要求

- **Go 1.24+**（本仓库在 Windows amd64 / Go 1.27 下验证）
- **Node.js 20+ & pnpm**
- **Wails CLI v2**：`go install github.com/wailsapp/wails/v2/cmd/wails@latest`
- Windows WebView2 Runtime（Windows 10/11 默认内置）

### 运行测试

```powershell
# Go 后端单元测试与本地回环 SSH/SFTP 全链路集成测试
go test -count=1 -v ./...

# 前端类型检查与生产构建
pnpm --dir frontend install
pnpm --dir frontend run build
```

### 构建单文件 `OpenShell.exe`

```powershell
wails build -clean
```

构建完成后，单文件可执行程序位于：

```text
build/bin/OpenShell.exe
```

可直接复制到任意目录或 U 盘中双击运行；个人主机配置、指纹库与偏好设置保存在 `%USERPROFILE%\.openshell`（可通过环境变量 `OPENSHELL_CONFIG_DIR` 指定隔离配置目录）。
