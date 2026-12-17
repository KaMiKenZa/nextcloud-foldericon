<?php

declare(strict_types=1);

// SPDX-FileCopyrightText: 2026 KaMiKenZa
// SPDX-License-Identifier: AGPL-3.0-or-later

return [
	'routes' => [
		['name' => 'icon#icons', 'url' => '/api/icons', 'verb' => 'GET'],
		['name' => 'icon#images', 'url' => '/api/folder/{id}/images', 'verb' => 'GET'],
		['name' => 'icon#set_icon', 'url' => '/api/folder/{id}', 'verb' => 'PUT'],
		['name' => 'icon#reset_icon', 'url' => '/api/folder/{id}', 'verb' => 'DELETE'],
		['name' => 'icon#set_from_file', 'url' => '/api/file/{id}/as-folder-icon', 'verb' => 'POST'],
		['name' => 'icon#thumb', 'url' => '/thumb/{id}', 'verb' => 'GET'],
	],
];
