<?php

declare(strict_types=1);

// SPDX-FileCopyrightText: 2026 KaMiKenZa
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\FolderIcon\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\DB\Types;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

class Version000200Date20261217000000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();

		if ($schema->hasTable('foldericon_icons')) {
			return null;
		}

		$table = $schema->createTable('foldericon_icons');
		// File id of the folder whose icon was chosen.
		$table->addColumn('folder_id', Types::BIGINT, [
			'notnull' => true,
			'unsigned' => true,
		]);
		// File id of the chosen image. 0 means "show the normal folder icon".
		$table->addColumn('icon_id', Types::BIGINT, [
			'notnull' => true,
			'unsigned' => true,
			'default' => 0,
		]);
		$table->addColumn('updated_by', Types::STRING, [
			'notnull' => false,
			'length' => 64,
		]);
		$table->addColumn('updated_at', Types::BIGINT, [
			'notnull' => true,
			'unsigned' => true,
			'default' => 0,
		]);
		$table->setPrimaryKey(['folder_id']);

		return $schema;
	}
}
