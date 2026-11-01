import { createHash } from 'node:crypto';
import * as zlib from 'node:zlib';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MINIMUM_NODE_VERSION = '22.15.0';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptDir, '..');
const lockFilePath = join(repoRoot, 'engine-artifacts.lock.json');

function requireSupportedNodeVersion() {
	const [major, minor] = process.versions.node.split('.').map(Number);
	const [requiredMajor, requiredMinor] = MINIMUM_NODE_VERSION.split('.').map(Number);
	const isSupported = major > requiredMajor || (major === requiredMajor && minor >= requiredMinor);

	if (!isSupported) {
		throw new Error(
			`Node.js >= ${MINIMUM_NODE_VERSION} is required: zlib zstd support was added in ` +
				`v22.15.0. Current version: ${process.versions.node}.`,
		);
	}

	if (typeof zlib.zstdDecompressSync !== 'function') {
		throw new Error(
			`node:zlib does not expose zstdDecompressSync on Node.js ${process.versions.node}. ` +
				`Node.js >= ${MINIMUM_NODE_VERSION} is required.`,
		);
	}
}

function sha256(bytes) {
	return createHash('sha256').update(bytes).digest('hex');
}

function assert(condition, message) {
	if (!condition) {
		throw new Error(message);
	}
}

async function fetchAndVerify(entry, label) {
	const response = await fetch(entry.url);
	assert(response.ok, `${label}: download failed with status ${response.status}`);

	const compressed = Buffer.from(await response.arrayBuffer());
	assert(
		compressed.length === entry.size,
		`${label}: compressed size mismatch (expected ${entry.size}, got ${compressed.length})`,
	);
	assert(
		sha256(compressed) === entry.sha256,
		`${label}: compressed sha256 mismatch (expected ${entry.sha256})`,
	);

	if (entry.encoding === 'identity') {
		return compressed;
	}

	const decompressed = zlib.zstdDecompressSync(compressed);
	assert(
		decompressed.length === entry.decompressed.size,
		`${label}: decompressed size mismatch (expected ${entry.decompressed.size}, got ${decompressed.length})`,
	);
	assert(
		sha256(decompressed) === entry.decompressed.sha256,
		`${label}: decompressed sha256 mismatch (expected ${entry.decompressed.sha256})`,
	);
	return decompressed;
}

async function writeAtomically(targetPath, bytes) {
	const tempPath = `${targetPath}.${process.pid}.tmp`;
	await mkdir(dirname(targetPath), { recursive: true });
	try {
		await writeFile(tempPath, bytes);
		await rename(tempPath, targetPath);
	} catch (error) {
		await rm(tempPath, { force: true });
		throw error;
	}
}

async function fileMatches(targetPath, expectedSha256) {
	try {
		const existing = await readFile(targetPath);
		return sha256(existing) === expectedSha256;
	} catch {
		return false;
	}
}

async function isArtifactUpToDate(entry) {
	const expectedSha256 = entry.encoding === 'identity' ? entry.sha256 : entry.decompressed.sha256;
	return fileMatches(join(repoRoot, entry.target), expectedSha256);
}

requireSupportedNodeVersion();

const lock = JSON.parse(await readFile(lockFilePath, 'utf8'));
assert(lock.schemaVersion === 1, `Unsupported lock file schema version: ${lock.schemaVersion}`);
assert(
	lock.testModels && typeof lock.testModels === 'object',
	'Lock file is missing the testModels section.',
);

const testModelEntries = Object.values(lock.testModels).flatMap((model) =>
	Object.entries(model.files),
);
const entries = [...Object.entries(lock.artifacts), ...testModelEntries];

const pending = [];
for (const [name, entry] of entries) {
	if (await isArtifactUpToDate(entry)) {
		console.log(`up to date: ${name} -> ${entry.target}`);
	} else {
		pending.push([name, entry]);
	}
}

for (const [name, entry] of pending) {
	const bytes = await fetchAndVerify(
		entry.encoding === 'identity'
			? entry
			: { ...entry.download, encoding: entry.encoding, decompressed: entry.decompressed },
		name,
	);
	const targetPath = join(repoRoot, entry.target);
	await writeAtomically(targetPath, bytes);
	console.log(`fetched: ${name} -> ${entry.target}`);
}

console.log(`Done. ${entries.length} artifacts verified.`);
