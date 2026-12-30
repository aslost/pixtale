<div align="center">
    <img src="https://img.mornglow.top/pixtale.webp" />
    <h1 align="center">Pixtale</h1>
    <strong align="center">A self-hosted cloud photo gallery app.</strong>
    <p>
        English | <a href="README.md">简体中文</a>
    </p>
    <img alt="Cloudflare" src="https://img.shields.io/badge/Cloudflare-F38020?logo=cloudflare&logoColor=white">
    <img alt="Docker" src="https://img.shields.io/badge/docker-ready-2496ED?logo=docker&logoColor=white">
    <img alt="MIT" src="https://img.shields.io/badge/license-MIT-blue">

</div>

## 💡 Introduction

Self-hosted cloud photo gallery for automatic mobile & desktop backup, with local, object storage, and Hugging Face backends; deploy on Cloudflare Workers or Docker.

## 🖥️ Installation
- [Deployment Guide](https://pixtale.aslost.com)
- [Live Demo](https://pixtale.mornglow.top)

### One-click deploy to Cloudflare

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/aslost/pixtale/tree/main/pixtale-next)

1. Click the button, authorize access, and wait for the deployment to finish. D1 and KV are created automatically.
2. In the Worker, open Settings → Variables and Secrets, add these three items with the Secret type, and deploy. Do not add them to the Build variables.

   | Name | Description |
   | --- | --- |
   | `JWT_SECRET` | Login signing key; use a long random string |
   | `ADMIN` | Administrator username |
   | `PASSWORD` | Administrator password |

3. Open the site. The first visit initializes the database and creates the administrator. If any secret is missing, the page tells you which one.

To see Worker metrics on the dashboard, also add `WORKER_NAME`, `CLOUDFLARE_ACCOUNT_ID`, and `CLOUDFLARE_API_TOKEN`.

One-click deploy does not read GitHub secrets. Configure secrets according to how you deploy; if any are missing, the page shows the matching steps:

| Deployment | Where to set secrets |
| --- | --- |
| One-click deploy | Settings → Variables and Secrets in the Worker |
| GitHub Actions | Settings → Secrets and variables → Actions in the repository |
| Docker | Container environment variables |

Use only one deployment method per Worker. If you already deploy with GitHub Actions, you can keep doing so. One-click deploy creates a separate database and does not migrate existing data.

## ✨ Features

- **💰 Zero-cost hosting:** Deploy to Cloudflare Workers with no server needed.

- **🖼️ Masonry Gallery:** Infinite scrolling with cursor pagination and virtualized rendering for improved performance.

- **🔄 Automatic Sync:** Automatically sync local photos to your gallery with [Pixtale Sync](https://github.com/pixtalelab/pixtale/releases).

- **🌄 Optimized Thumbnails:** Generates thumbnails and high-resolution previews for a better experience on slower networks.

- **📷 EXIF Metadata:** Reads EXIF metadata and organizes photos chronologically.

- **💻 Responsive Design:** Adapts to desktop and mobile screens.

- **☁️ Multiple Storage Backends:** Brings photos from local storage, S3, and Hugging Face together in one gallery.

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

`Pixtale` is open-source software licensed under the [MIT](LICENSE).
