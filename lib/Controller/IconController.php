<?php

declare(strict_types=1);

// SPDX-FileCopyrightText: 2026 KaMiKenZa
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\FolderIcon\Controller;

use OCA\FolderIcon\AppInfo\Application;
use OCA\FolderIcon\Service\IconService;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\FileDisplayResponse;
use OCP\AppFramework\Http\JSONResponse;
use OCP\AppFramework\Http\Response;
use OCP\Files\File;
use OCP\Files\Folder;
use OCP\Files\IRootFolder;
use OCP\IPreview;
use OCP\IRequest;
use OCP\IUserSession;
use Psr\Log\LoggerInterface;

class IconController extends Controller {
	private const MAX_IDS = 100;
	private const MAX_PICKER_IMAGES = 500;
	private const MAX_RAW_BYTES = 3 * 1024 * 1024;
	private const THUMB_CACHE_SECONDS = 60 * 60 * 24 * 30;

	public function __construct(
		IRequest $request,
		private IRootFolder $rootFolder,
		private IPreview $preview,
		private IUserSession $userSession,
		private IconService $icons,
		private LoggerInterface $logger,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	private function userId(): ?string {
		return $this->userSession->getUser()?->getUID();
	}

	private function userFolder(): ?Folder {
		$uid = $this->userId();
		return $uid === null ? null : $this->rootFolder->getUserFolder($uid);
	}

	/**
	 * Icon info for many folders at once. ids = comma separated folder file ids.
	 */
	#[NoAdminRequired]
	#[NoCSRFRequired]
	public function icons(string $ids = ''): JSONResponse {
		$userFolder = $this->userFolder();
		if ($userFolder === null) {
			return new JSONResponse([], Http::STATUS_UNAUTHORIZED);
		}

		$folderIds = array_slice(array_values(array_unique(array_filter(
			array_map('intval', explode(',', $ids)),
			static fn (int $id): bool => $id > 0,
		))), 0, self::MAX_IDS);

		$choices = $this->icons->getChoices($folderIds);
		$result = [];
		foreach ($folderIds as $folderId) {
			try {
				$folder = $userFolder->getFirstNodeById($folderId);
				$result[(string)$folderId] = $folder instanceof Folder
					? $this->icons->resolve($folder, $userFolder, $choices[$folderId] ?? null)
					: null;
			} catch (\Throwable $e) {
				$this->logger->debug('foldericon: could not resolve folder ' . $folderId, ['exception' => $e]);
				$result[(string)$folderId] = null;
			}
		}

		return new JSONResponse(['icons' => (object)$result]);
	}

	/**
	 * Images the user can pick from for one folder.
	 */
	#[NoAdminRequired]
	#[NoCSRFRequired]
	public function images(int $id): JSONResponse {
		$userFolder = $this->userFolder();
		$folder = $userFolder?->getFirstNodeById($id);
		if (!$folder instanceof Folder) {
			return new JSONResponse(['message' => 'Folder not found'], Http::STATUS_NOT_FOUND);
		}

		$all = $this->icons->listImages($folder);
		$images = array_map(fn (File $file): array => [
			'id' => (int)$file->getId(),
			'name' => $file->getName(),
			'v' => $this->icons->describe($file, 'auto')['v'],
		], array_slice($all, 0, self::MAX_PICKER_IMAGES));

		$choice = $this->icons->getChoices([$id])[$id] ?? null;

		return new JSONResponse([
			'images' => $images,
			'total' => count($all),
			'choice' => $choice,
			'current' => $this->icons->resolve($folder, $userFolder, $choice),
			'canEdit' => $folder->isUpdateable(),
		]);
	}

	/**
	 * Choose an image for a folder. iconId = 0 keeps the normal folder icon.
	 */
	#[NoAdminRequired]
	public function setIcon(int $id, int $iconId = 0): JSONResponse {
		$userFolder = $this->userFolder();
		$folder = $userFolder?->getFirstNodeById($id);
		if (!$folder instanceof Folder) {
			return new JSONResponse(['message' => 'Folder not found'], Http::STATUS_NOT_FOUND);
		}
		if (!$folder->isUpdateable()) {
			return new JSONResponse(['message' => 'No permission to change this folder'], Http::STATUS_FORBIDDEN);
		}
		if ($iconId > 0) {
			$image = $userFolder->getFirstNodeById($iconId);
			if ($image === null || !$this->icons->isUsableImage($image)) {
				return new JSONResponse(['message' => 'Image not found'], Http::STATUS_BAD_REQUEST);
			}
		}

		$this->icons->setChoice($id, max(0, $iconId), (string)$this->userId());

		return new JSONResponse([
			'folderId' => $id,
			'icon' => $this->icons->resolve($folder, $userFolder, max(0, $iconId)),
		]);
	}

	/**
	 * Go back to the automatic icon (foldericon.* file or first image).
	 */
	#[NoAdminRequired]
	public function resetIcon(int $id): JSONResponse {
		$userFolder = $this->userFolder();
		$folder = $userFolder?->getFirstNodeById($id);
		if (!$folder instanceof Folder) {
			return new JSONResponse(['message' => 'Folder not found'], Http::STATUS_NOT_FOUND);
		}
		if (!$folder->isUpdateable()) {
			return new JSONResponse(['message' => 'No permission to change this folder'], Http::STATUS_FORBIDDEN);
		}

		$this->icons->resetChoice($id);

		return new JSONResponse([
			'folderId' => $id,
			'icon' => $this->icons->resolve($folder, $userFolder, null),
		]);
	}

	/**
	 * Use an image file as the icon of the folder that contains it.
	 */
	#[NoAdminRequired]
	public function setFromFile(int $id): JSONResponse {
		$userFolder = $this->userFolder();
		$image = $userFolder?->getFirstNodeById($id);
		if ($image === null || !$this->icons->isUsableImage($image)) {
			return new JSONResponse(['message' => 'Image not found'], Http::STATUS_NOT_FOUND);
		}
		$folder = $image->getParent();
		if (!$folder->isUpdateable()) {
			return new JSONResponse(['message' => 'No permission to change this folder'], Http::STATUS_FORBIDDEN);
		}

		$folderId = (int)$folder->getId();
		$this->icons->setChoice($folderId, (int)$image->getId(), (string)$this->userId());

		return new JSONResponse([
			'folderId' => $folderId,
			'icon' => $this->icons->describe($image, 'chosen'),
		]);
	}

	/**
	 * Small square thumbnail. The URL carries ?v=<version>, so the browser can keep it for a month.
	 */
	#[NoAdminRequired]
	#[NoCSRFRequired]
	public function thumb(int $id, int $s = 128): Response {
		$size = max(32, min(512, $s));
		$file = $this->userFolder()?->getFirstNodeById($id);
		if (!$file instanceof File || !$this->icons->isUsableImage($file)) {
			return new JSONResponse([], Http::STATUS_NOT_FOUND);
		}

		try {
			$preview = $this->preview->getPreview($file, $size, $size, true);
			$response = new FileDisplayResponse($preview, Http::STATUS_OK, [
				'Content-Type' => $preview->getMimeType(),
			]);
		} catch (\Throwable $e) {
			// No preview provider for this file: send small raster files as they are.
			if (!in_array($file->getMimetype(), IconService::RASTER_MIMES, true) || $file->getSize() > self::MAX_RAW_BYTES) {
				return new JSONResponse([], Http::STATUS_NOT_FOUND);
			}
			$response = new FileDisplayResponse($file, Http::STATUS_OK, [
				'Content-Type' => $file->getMimetype(),
			]);
		}

		$response->addHeader('X-Content-Type-Options', 'nosniff');
		$response->cacheFor(self::THUMB_CACHE_SECONDS, false, true);
		return $response;
	}
}
