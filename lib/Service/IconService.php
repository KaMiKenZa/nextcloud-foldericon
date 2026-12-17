<?php

declare(strict_types=1);

// SPDX-FileCopyrightText: 2026 KaMiKenZa
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\FolderIcon\Service;

use OCP\DB\QueryBuilder\IQueryBuilder;
use OCP\Files\File;
use OCP\Files\Folder;
use OCP\Files\Node;
use OCP\IDBConnection;
use OCP\IPreview;

class IconService {
	public const TABLE = 'foldericon_icons';

	/** Files with these names win over the "first image" rule. */
	private const NAMED_ICONS = [
		'foldericon.png',
		'foldericon.jpg',
		'foldericon.jpeg',
		'foldericon.webp',
		'foldericon.gif',
		'foldericon',
	];

	/** Raster formats a browser can show even if no preview provider handles them. */
	public const RASTER_MIMES = [
		'image/png',
		'image/jpeg',
		'image/gif',
		'image/webp',
		'image/bmp',
	];

	public function __construct(
		private IDBConnection $db,
		private IPreview $preview,
	) {
	}

	public function isUsableImage(Node $node): bool {
		if (!$node instanceof File) {
			return false;
		}
		$mime = $node->getMimetype();
		if (!str_starts_with($mime, 'image/') || $mime === 'image/svg+xml') {
			return false;
		}
		return in_array($mime, self::RASTER_MIMES, true) || $this->preview->isMimeSupported($mime);
	}

	/**
	 * Images directly inside the folder, sorted the way Files sorts by name.
	 *
	 * @return File[]
	 */
	public function listImages(Folder $folder, int $limit = 0): array {
		$images = [];
		foreach ($folder->getDirectoryListing() as $child) {
			if (str_starts_with($child->getName(), '.')) {
				continue;
			}
			if ($this->isUsableImage($child)) {
				$images[] = $child;
			}
		}
		usort($images, static fn (File $a, File $b): int => strnatcasecmp($a->getName(), $b->getName()));
		return $limit > 0 ? array_slice($images, 0, $limit) : $images;
	}

	/**
	 * @param int[] $folderIds
	 * @return array<int, int> folder id => chosen icon id (0 = plain folder icon)
	 */
	public function getChoices(array $folderIds): array {
		if ($folderIds === []) {
			return [];
		}
		$qb = $this->db->getQueryBuilder();
		$qb->select('folder_id', 'icon_id')
			->from(self::TABLE)
			->where($qb->expr()->in('folder_id', $qb->createNamedParameter($folderIds, IQueryBuilder::PARAM_INT_ARRAY)));
		$result = $qb->executeQuery();
		$choices = [];
		while ($row = $result->fetch()) {
			$choices[(int)$row['folder_id']] = (int)$row['icon_id'];
		}
		$result->closeCursor();
		return $choices;
	}

	public function setChoice(int $folderId, int $iconId, string $userId): void {
		$qb = $this->db->getQueryBuilder();
		$qb->update(self::TABLE)
			->set('icon_id', $qb->createNamedParameter($iconId, IQueryBuilder::PARAM_INT))
			->set('updated_by', $qb->createNamedParameter($userId))
			->set('updated_at', $qb->createNamedParameter(time(), IQueryBuilder::PARAM_INT))
			->where($qb->expr()->eq('folder_id', $qb->createNamedParameter($folderId, IQueryBuilder::PARAM_INT)));
		if ($qb->executeStatement() > 0) {
			return;
		}

		$qb = $this->db->getQueryBuilder();
		$qb->insert(self::TABLE)
			->values([
				'folder_id' => $qb->createNamedParameter($folderId, IQueryBuilder::PARAM_INT),
				'icon_id' => $qb->createNamedParameter($iconId, IQueryBuilder::PARAM_INT),
				'updated_by' => $qb->createNamedParameter($userId),
				'updated_at' => $qb->createNamedParameter(time(), IQueryBuilder::PARAM_INT),
			]);
		$qb->executeStatement();
	}

	public function resetChoice(int $folderId): void {
		$qb = $this->db->getQueryBuilder();
		$qb->delete(self::TABLE)
			->where($qb->expr()->eq('folder_id', $qb->createNamedParameter($folderId, IQueryBuilder::PARAM_INT)));
		$qb->executeStatement();
	}

	/**
	 * Works out which image a folder should show.
	 * Order: image chosen in the UI, then a foldericon.* file, then the first image.
	 *
	 * @param int|null $choice what getChoices() returned for this folder (null = nothing chosen)
	 * @return array{id:int, v:string, mode:string}|null null = keep the normal folder icon
	 */
	public function resolve(Folder $folder, Folder $userFolder, ?int $choice): ?array {
		if ($choice === 0) {
			return null;
		}
		if ($choice !== null) {
			$chosen = $userFolder->getFirstNodeById($choice);
			if ($chosen !== null && $this->isUsableImage($chosen)) {
				return $this->describe($chosen, 'chosen');
			}
			// The chosen image is gone or not visible to this user: fall back to automatic.
		}

		$first = null;
		$firstName = null;
		foreach ($folder->getDirectoryListing() as $child) {
			if (!$child instanceof File) {
				continue;
			}
			$name = $child->getName();
			if (in_array(strtolower($name), self::NAMED_ICONS, true)) {
				return $this->describe($child, 'file');
			}
			if (str_starts_with($name, '.') || !$this->isUsableImage($child)) {
				continue;
			}
			if ($firstName === null || strnatcasecmp($name, $firstName) < 0) {
				$first = $child;
				$firstName = $name;
			}
		}

		return $first !== null ? $this->describe($first, 'auto') : null;
	}

	/**
	 * @return array{id:int, v:string, mode:string}
	 */
	public function describe(Node $node, string $mode): array {
		return [
			'id' => (int)$node->getId(),
			'v' => substr(md5((string)$node->getEtag() . ':' . $node->getMTime()), 0, 12),
			'mode' => $mode,
		];
	}
}
