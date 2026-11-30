<div align="center">
    <img src="https://img.mornglow.top/logo.png" width="64px" />
    <h1 align="center">Pixtale</h1>
    <strong align="center">基于 Cloudflare 的瀑布流相册应用</strong>
    <p></p>
    <img alt="Cloudflare online" src="https://img.shields.io/badge/Cloudflare-online-F38020?labelColor=black&logo=cloudflare&logoColor=white&style=flat-square">
    <img alt="Docker" src="https://img.shields.io/badge/docker-ready-2496ED?labelColor=black&logo=docker&logoColor=white&style=flat-square">
    <img alt="AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-blue?labelColor=black&style=flat-square">
    <p>
        <a href="https://pixtale.mornglow.top">在线演示</a> · <a href="https://pixtale.aslost.com">部署文档</a> ·
        <a href="README_EN.md">English</a> | 简体中文
    </p>
</div>

## 💡 前言

**Pixtale** 是一个自托管的云端存储相册应用，使用 **本地、对象存储、Hugging Face** 等方式作为存储空间，配合本项目的同步工具可自动将电脑照片同步至云端，支持 **Cloudflare Workers** 和 **Docker** 部署

## 💻 项目预览

<table>
  <tr>
    <td><img src="https://img.mornglow.top/demo.jpg" /></td>
    <td><img src="https://img.mornglow.top/demo1.jpg" /></td>
  </tr>
  <tr>
    <td><img src="https://img.mornglow.top/demo2.jpg" /></td>
    <td><img src="https://img.mornglow.top/demo3.jpg" /></td>
  </tr>
</table>

## ✨ 功能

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

`Pixtale` 是基于 [AGPL-3.0](LICENSE) 许可证的开源软件
