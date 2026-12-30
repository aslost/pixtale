<div align="center">
    <img src="https://img.mornglow.top/pixtale.webp" />
    <h1 align="center">Pixtale</h1>
    <strong align="center">一个自托管云相册应用</strong>
    <p>
        <a href="README_EN.md">English</a> | 简体中文
    </p>
    <img alt="Cloudflare" src="https://img.shields.io/badge/Cloudflare-F38020?logo=cloudflare&logoColor=white">
    <img alt="Docker" src="https://img.shields.io/badge/docker-ready-2496ED?logo=docker&logoColor=white">
    <img alt="MIT" src="https://img.shields.io/badge/license-MIT-blue">
</div>

## 💡 前言

Pixtale 是一个自托管的云端相册应用，用于自动备份手机和电脑照片视频到云端，使用本地、对象存储、Hugging Face 等方式作为存储空间，支持 Cloudflare Workers 和 Docker 部署

## 🖥️ 安装

- [部署教程](https://pixtale.aslost.com)
- [在线演示](https://pixtale.mornglow.top)

### 一键部署到 Cloudflare

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/korori236/pixtale/tree/main/pixtale-next)

## ✨ 功能

- **💰 零成本使用**： 可部署到 Cloudflare Workers 无需购买服务器

- **🖼️ 瀑布流列表**：瀑布流无限滚动，采用游标分页+虚拟滚动优化性能

- **🔄 自动同步**：配合本项目的 [Pixtale Sync](https://github.com/pixtalelab/pixtale/releases)，可自同步至云端

- **🌄 缩略图优化**：生成缩略图和高清图，优化在弱网环境下的体验

- **📷 EXIF解析**：解析记录照片EXIF信息，按时间线排列照片

- **💻 响应式设计**：响应式布局自动适配PC和大部分手机端浏览器

- **☁️ 聚合存储**：支持使用本地、 对象存储等方式聚合存储

- **👥 多用户**：支持添加不同用户，提供多用户使用支持与管理

## 🛠️ 技术栈

- **全栈框架：** [Next.js](https://nextjs.org/)

- **Web框架：** [Hono](https://hono.dev/)

- **ORM：** [Drizzle](https://orm.drizzle.team/)

- **数据库：** [SQLite](https://sqlite.org/)

- **UI组件：** [shadcn/ui](https://ui.shadcn.com/)

## 🤝 友情社区
[LINUXDO](https://linux.do)

## 📄 许可证

`Pixtale` 是基于 [MIT](LICENSE) 许可证的开源软件
