#!/usr/bin/env node
// Builds src/models/catalog.json from Mozilla Remote Settings records. The monitor
// changes timestamp only busts the changeset cache via _expected — it is not a content
// version; the returned changeset timestamp becomes catalogVersion.

import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { buildModelCatalog, summarizeGroups } from './builder.mjs';

const SERVER_ROOT_URL = 'https://firefox.settings.services.mozilla.com/v1/';
const MONITOR_CHANGESET_URL =
	'https://firefox.settings.services.mozilla.com/v1/buckets/monitor/collections/changes/changeset?_expected=0';
const BUCKET = 'main';
const COLLECTION = 'translations-models-v2';
const OUTPUT_PATH = fileURLToPath(new URL('../../src/models/catalog.json', import.meta.url));

async function main() {
	const listOnly = process.argv.includes('--list');
	const userAgent = await buildUserAgent();

	const attachmentBaseUrl = await fetchAttachmentBaseUrl(userAgent);
	const expectedTimestamp = await fetchCollectionTimestamp(userAgent);
	const changeset = await fetchChangeset(expectedTimestamp, userAgent);

	// catalogVersion identifies the records in the fetched snapshot, so it comes from the
	// changeset response; the monitor timestamp only chose the cache-busting _expected.
	const snapshotTimestamp = changeset.timestamp;
	if (!Number.isSafeInteger(snapshotTimestamp) || snapshotTimestamp <= 0) {
		throw new Error(
			`Changeset timestamp must be a positive safe integer (got ${snapshotTimestamp}).`,
		);
	}

	if (listOnly) {
		printGroupSummary(changeset.changes);

		return;
	}

	const excluded = [];
	const catalog = buildModelCatalog({
		records: changeset.changes,
		attachmentBaseUrl,
		snapshotTimestamp,
		log: (message) => excluded.push(message),
	});

	const serialized = `${JSON.stringify(catalog, null, '\t')}\n`;
	await writeFile(OUTPUT_PATH, serialized, 'utf8');

	const modelCount = catalog.models.length;
	const fileCount = catalog.models.reduce((total, model) => total + model.files.length, 0);

	console.log(`Wrote ${OUTPUT_PATH}`);
	console.log(`catalogVersion=${catalog.catalogVersion} (upstream changeset timestamp)`);
	console.log(`catalogPolicyVersion=${catalog.catalogPolicyVersion}`);
	console.log(`catalogDigest=${catalog.catalogDigest}`);
	console.log(`models=${modelCount} files=${fileCount}`);

	if (excluded.length > 0) {
		console.log(`\nExcluded records (${excluded.length}):`);
		for (const message of excluded) {
			console.log(`  - ${message}`);
		}
	}
}

async function buildUserAgent() {
	const packagePath = fileURLToPath(new URL('../../package.json', import.meta.url));
	const manifest = JSON.parse(await readFile(packagePath, 'utf8'));

	return `${manifest.name}/${manifest.version} (model catalog generator)`;
}

async function fetchJson(url, userAgent) {
	const response = await fetch(url, {
		headers: { 'User-Agent': userAgent },
	});

	if (!response.ok) {
		throw new Error(`Request to ${url} failed with HTTP ${response.status}.`);
	}

	return response.json();
}

async function fetchAttachmentBaseUrl(userAgent) {
	const root = await fetchJson(SERVER_ROOT_URL, userAgent);
	const baseUrl = root?.capabilities?.attachments?.base_url;

	if (typeof baseUrl !== 'string' || !baseUrl.startsWith('https://')) {
		throw new Error('Server capabilities do not provide an HTTPS attachments base_url.');
	}

	return baseUrl;
}

async function fetchCollectionTimestamp(userAgent) {
	const monitor = await fetchJson(MONITOR_CHANGESET_URL, userAgent);
	const record = monitor.changes?.find(
		(entry) => entry.bucket === BUCKET && entry.collection === COLLECTION,
	);

	if (record === undefined || typeof record.last_modified !== 'number') {
		throw new Error(`Monitor changes does not list '${BUCKET}/${COLLECTION}'.`);
	}

	return record.last_modified;
}

async function fetchChangeset(expectedTimestamp, userAgent) {
	const changesetUrl = `https://firefox.settings.services.mozilla.com/v1/buckets/${BUCKET}/collections/${COLLECTION}/changeset?_expected=${expectedTimestamp}`;
	const changeset = await fetchJson(changesetUrl, userAgent);

	if (!Array.isArray(changeset.changes)) {
		throw new Error(`Changeset response does not contain a 'changes' array (${changesetUrl}).`);
	}

	return changeset;
}

function printGroupSummary(records) {
	const groups = summarizeGroups(records).sort((left, right) =>
		`${left.sourceLanguage}-${left.targetLanguage}`.localeCompare(
			`${right.sourceLanguage}-${right.targetLanguage}`,
		),
	);

	for (const group of groups) {
		const direction = `${group.sourceLanguage} -> ${group.targetLanguage}`;
		const disposition = group.disposition === 'ok' ? '' : `  [${group.disposition}]`;

		console.log(
			`${direction.padEnd(16)} ${group.architecture.padEnd(13)} v${group.version.padEnd(5)} ` +
				`filter='${group.filterExpression}'  files: ${group.roles.join(', ')}${disposition}`,
		);
	}

	console.log(`\n${groups.length} upstream group(s).`);
}

main().catch((error) => {
	console.error(`error: ${error.message}`);
	process.exitCode = 1;
});
