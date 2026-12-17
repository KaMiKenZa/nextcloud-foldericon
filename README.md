# Folder Icon for Nextcloud

Folder Icon is a small Nextcloud app that shows a picture as the folder icon in the Files web UI.

Latest version: `0.2.1`

## How It Works

Each folder icon picks its picture in this order:

1. **The picture you chose.** Hover a folder and click the small image button at the corner of its icon, or open the folder's `…` menu and choose **Choose folder icon**. Pick any image in that folder, **Automatic (first image)**, or **Normal folder icon**. On an image file, **Use as folder icon** sets it for the folder that contains it.
2. **A file named** `foldericon.png`, `foldericon.jpg`, `foldericon.jpeg`, `foldericon.webp`, `foldericon.gif` or `foldericon`.
3. **The first image in the folder**, sorted by name.

The choice is saved on the server per folder, so everyone who can see the folder sees the same icon. Changing it needs edit permission on the folder.

Icons are small thumbnails (128 px, 256 px in grid view) made by Nextcloud's preview system. The browser keeps them for 30 days, and the folder-to-icon list is cached in the browser and re-checked in the background every 5 minutes, so returning to a folder shows icons straight away.

## Requirements

- Nextcloud 32, 33, 34 or 35
- Files app enabled

## Installation

Install the latest release from GitHub:

```bash
cd /tmp
curl -L https://github.com/KaMiKenZa/nextcloud-foldericon/archive/refs/tags/v0.2.1.tar.gz -o foldericon.tar.gz
tar -xzf foldericon.tar.gz

sudo rm -rf /var/www/nextcloud/apps/foldericon
sudo cp -a nextcloud-foldericon-0.2.1 /var/www/nextcloud/apps/foldericon
sudo chown -R www-data:www-data /var/www/nextcloud/apps/foldericon

sudo -u www-data php /var/www/nextcloud/occ app:enable foldericon
sudo -u www-data php /var/www/nextcloud/occ upgrade
```

If you already cloned this repository manually, copy it into your Nextcloud apps directory:

```bash
cp -r foldericon /var/www/nextcloud/apps/foldericon
chown -R www-data:www-data /var/www/nextcloud/apps/foldericon
sudo -u www-data php /var/www/nextcloud/occ app:enable foldericon
```

Then reload the Nextcloud Files page.

## Update

To update to the latest version, repeat the installation commands above. Then run:

```bash
sudo -u www-data php /var/www/nextcloud/occ upgrade
sudo -u www-data php /var/www/nextcloud/occ app:list | grep foldericon
```

The app list should show `foldericon: 0.2.1`.

## Notes

- This affects the Nextcloud web Files UI only.
- Mobile apps and desktop sync clients may still show the default folder icon.
- Version 0.2.0 added a database table (`oc_foldericon_icons`); `occ upgrade` creates it.
- Folders are looked up in batches of up to 60 per request, only for rows that are on screen.

## License

Copyright (c) 2026 KaMiKenZa.

Licensed under the GNU Affero General Public License v3.0 or later.
