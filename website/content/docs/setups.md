---
title: "Community setups"
group: "Guides"
order: 8
---

# Community setups

Install a setup someone else shared, or share yours. Browse them on the [setups page](/setups/), filter by language, tag or tool, or use the terminal. Setups live in a public registry on GitHub, [ikramawol/dkit-setups](https://github.com/ikramawol/dkit-setups), and anyone can add one with a pull request.

```powershell
dkit setup list                       # browse, most liked first
dkit setup list python docker         # search
dkit setup info someone/fullstack     # what's in it; ✓ marks what you already have
dkit setup install someone/fullstack  # pick the tools to install and the stacks to save
```

## What a setup contains

Tools from dkit's [catalog](/docs/catalog/) and [stacks](/docs/stacks/). That's all: no editor extensions, settings, scripts, names, emails or file paths. Installing someone's setup can only install catalog tools, the same way `dkit install` does, and you choose which ones. Stacks are saved to your stacks, so `dkit stack install <id>` can use them.

## Share yours

```powershell
dkit setup share
```

dkit asks which of your installed tools and saved stacks to include, your GitHub username, a name, and up to 3 tags (full-stack, frontend, backend, mobile, data, ai, devops, beginner) so people can find it. It shows the exact file, then gives you a link that opens GitHub with the file filled in. Click **Propose new file** and **Create pull request**. You don't need Git.

Your setup goes in `setups/<your-github-username>/<id>.json`. The registry only accepts files in your own folder, checked against the account that opened the pull request.

To check a file yourself: `dkit setup check my-setup.json`.

## Likes and reviews

Each setup gets a discussion on GitHub. 👍 it to like the setup, and comment to review it or ask its author something. The setups page shows the 👍 count and the latest reviews, and `dkit setup list` sorts by 👍. Both refresh once a day. The registry's maintainers can also feature setups, which are shown first.
