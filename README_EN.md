<div align="center">
    <img src="https://img.022335.xyz/logo.png" width="64px" />
    <h1 align="center">Pixtale</h1>
    <p></p>
    <p align="center">A self-hosted cloud photo gallery</p>
    <p>
        <a href="https://022335.xyz">Live Demo</a> · <a href="https://pixtale.aslost.com/en">Deployment Guide</a> ·
        English | <a href="README.md">简体中文</a>
    </p>
    <img alt="Cloudflare online" src="https://img.shields.io/badge/Cloudflare-online-F38020?labelColor=black&logo=cloudflare&logoColor=white&style=flat-square">
    <img alt="Docker" src="https://img.shields.io/badge/docker-ready-2496ED?labelColor=black&logo=docker&logoColor=white&style=flat-square">
    <img alt="AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-blue?labelColor=black&style=flat-square">
</div>

## 💡 Introduction

**Pixtale** is a self-hosted cloud photo gallery application that supports local and object storage backends. Paired with its companion sync tool, it automatically backs up photos from your computer to the cloud, with support for **Cloudflare Workers** and **Docker** deployments.

## 💻 Screenshots

<table>
  <tr>
    <td><img src="https://img.022335.xyz/demo.jpg" /></td>
    <td><img src="https://img.022335.xyz/demo1.jpg" /></td>
  </tr>
  <tr>
    <td><img src="https://img.022335.xyz/demo2.jpg" /></td>
    <td><img src="https://img.022335.xyz/demo3.jpg" /></td>
  </tr>
</table>

## ✨ Features

- **🖼️ Masonry Gallery:** Infinite scrolling with cursor pagination and virtualized rendering for improved performance.

- **🔄 Automatic Sync:** Automatically sync local photos to your gallery with [Pixtale Sync](https://github.com/pixtalelab/pixtale/releases).

- **🌄 Optimized Thumbnails:** Generates thumbnails and high-resolution previews for a better experience on slower networks.

- **📷 EXIF Metadata:** Reads EXIF metadata and organizes photos chronologically.

- **💻 Responsive Design:** Adapts to desktop and mobile screens.

- **☁️ Multiple Storage Backends:** Brings photos from local storage and S3 together in one gallery.

- **👥 Multi-user Support:** Create and manage multiple user accounts.

## 🛠️ Tech Stack

- **Full-stack Framework:** [Next.js](https://nextjs.org/)

- **Web Framework:** [Hono](https://hono.dev/)

- **ORM:** [Drizzle](https://orm.drizzle.team/)

- **Database:** [SQLite](https://sqlite.org/)

- **UI Components:** [shadcn/ui](https://ui.shadcn.com/)

## 🤝 Community

[LINUXDO](https://linux.do)

## 📄 License

`Pixtale` is open-source software licensed under the [AGPL-3.0](LICENSE).
