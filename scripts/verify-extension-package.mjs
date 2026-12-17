import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const scriptDir = new URL('.', import.meta.url).pathname;
const repoRoot = join(scriptDir, '..');
const lockFilePath = join(repoRoot, 'engine-artifacts.lock.json');
const outputRoot = join(repoRoot, '.output');

const BUILT_TARGETS = ['chrome-mv3', 'firefox-mv3'];

const failures = [];

function sha256(bytes) {
	return createHash('sha256').update(bytes).digest('hex');
}

function fail(message) {
	failures.push(message);
}

async function readLockEngineArtifacts() {
	const lock = JSON.parse(await readFile(lockFilePath, 'utf8'));
	const artifacts = [];

	for (const [name, entry] of Object.entries(lock.artifacts)) {
		if (!entry.target.startsWith('public/engine/')) {
			continue;
		}

		const relativePath = entry.target.slice('public/'.length);
		const expectedSha256 = entry.encoding === 'identity' ? entry.sha256 : entry.decompressed.sha256;
		const expectedSize = entry.encoding === 'identity' ? entry.size : entry.decompressed.size;

		artifacts.push({ name, relativePath, expectedSha256, expectedSize });
	}

	return artifacts;
}

async function listZipEntryNames(zipPath) {
	const bytes = await readFile(zipPath);

	const eocdSignature = 0x06054b50;
	let eocdOffset = -1;

	for (let i = bytes.length - 22; i >= 0 && i >= bytes.length - 22 - 65535; i -= 1) {
		if (bytes.readUInt32LE(i) === eocdSignature) {
			eocdOffset = i;
			break;
		}
	}

	if (eocdOffset === -1) {
		throw new Error('zip end-of-central-directory record not found');
	}

	const entryCount = bytes.readUInt16LE(eocdOffset + 10);
	let entryOffset = bytes.readUInt32LE(eocdOffset + 16);
	const names = [];

	for (let i = 0; i < entryCount; i += 1) {
		if (bytes.readUInt32LE(entryOffset) !== 0x02014b50) {
			throw new Error('malformed zip central directory');
		}

		const nameLength = bytes.readUInt16LE(entryOffset + 28);
		const extraLength = bytes.readUInt16LE(entryOffset + 30);
		const commentLength = bytes.readUInt16LE(entryOffset + 32);
		const nameStart = entryOffset + 46;
		names.push(bytes.toString('utf8', nameStart, nameStart + nameLength));

		entryOffset = nameStart + nameLength + extraLength + commentLength;
	}

	return names;
}

async function verifyBuiltTarget(engineArtifacts, target) {
	for (const artifact of engineArtifacts) {
		const filePath = join(outputRoot, target, artifact.relativePath);
		let bytes;

		try {
			bytes = await readFile(filePath);
		} catch {
			fail(`${target}: missing required engine file ${artifact.relativePath}`);
			continue;
		}

		if (bytes.length !== artifact.expectedSize) {
			fail(
				`${target}/${artifact.relativePath}: size mismatch (expected ${artifact.expectedSize}, got ${bytes.length})`,
			);
			continue;
		}

		if (sha256(bytes) !== artifact.expectedSha256) {
			fail(`${target}/${artifact.relativePath}: sha256 mismatch`);
		}
	}

	await verifyLicenseFiles(target);
}

const APPLICATION_LICENSE_FILE = 'LICENSE';
const applicationLicense = await readFile(join(repoRoot, APPLICATION_LICENSE_FILE), 'utf8');

const REQUIRED_NOTICE_FILE = 'THIRD_PARTY_NOTICES.md';
const REQUIRED_LICENSE_DIRECTORY = 'LICENSES';

async function verifyLicenseFiles(target) {
	try {
		const license = await readFile(join(outputRoot, target, APPLICATION_LICENSE_FILE), 'utf8');

		if (license !== applicationLicense) {
			fail(`${target}/${APPLICATION_LICENSE_FILE}: does not match the application license`);
		}
	} catch {
		fail(`${target}: missing required ${APPLICATION_LICENSE_FILE}`);
	}

	const noticePath = join(outputRoot, target, REQUIRED_NOTICE_FILE);

	try {
		const notice = await readFile(noticePath, 'utf8');

		if (!notice.includes('Production Dependencies')) {
			fail(`${target}/${REQUIRED_NOTICE_FILE}: production dependency inventory is missing`);
		}
	} catch {
		fail(`${target}: missing required ${REQUIRED_NOTICE_FILE}`);
	}

	let licenseFiles;

	try {
		licenseFiles = (await readdir(join(outputRoot, target, REQUIRED_LICENSE_DIRECTORY))).filter(
			(name) => name.endsWith('.txt'),
		);
	} catch {
		fail(`${target}: missing required ${REQUIRED_LICENSE_DIRECTORY}/ directory`);
		return;
	}

	if (licenseFiles.length < 2) {
		fail(`${target}/${REQUIRED_LICENSE_DIRECTORY}: expected bundled license texts`);
	}
}

async function findReleaseZips() {
	const entries = await readdir(outputRoot);
	return entries.filter((name) => name.endsWith('.zip') && !name.endsWith('-sources.zip'));
}

async function verifyZip(zipPath, engineArtifacts) {
	let entryNames;

	try {
		entryNames = await listZipEntryNames(zipPath);
	} catch (error) {
		fail(`${zipPath}: unable to read zip contents (${error.message})`);
		return;
	}

	for (const artifact of engineArtifacts) {
		if (!entryNames.includes(artifact.relativePath)) {
			fail(`${zipPath}: missing required engine file ${artifact.relativePath}`);
		}
	}

	if (!entryNames.includes(APPLICATION_LICENSE_FILE)) {
		fail(`${zipPath}: missing required ${APPLICATION_LICENSE_FILE}`);
	}

	if (!entryNames.includes(REQUIRED_NOTICE_FILE)) {
		fail(`${zipPath}: missing required ${REQUIRED_NOTICE_FILE}`);
	}

	if (!entryNames.some((name) => name.startsWith(`${REQUIRED_LICENSE_DIRECTORY}/`))) {
		fail(`${zipPath}: missing required ${REQUIRED_LICENSE_DIRECTORY}/ entries`);
	}
}

const engineArtifacts = await readLockEngineArtifacts();

if (engineArtifacts.length === 0) {
	fail('engine-artifacts.lock.json defines no public/engine artifacts');
}

for (const target of BUILT_TARGETS) {
	await verifyBuiltTarget(engineArtifacts, target);
}

const releaseZips = await findReleaseZips();

if (releaseZips.length === 0) {
	fail('.output contains no release zip files (run pnpm zip and pnpm zip:firefox first)');
}

for (const zipName of releaseZips) {
	await verifyZip(join(outputRoot, zipName), engineArtifacts);
}

if (failures.length > 0) {
	console.error(`Extension package verification failed with ${failures.length} problem(s):`);

	for (const failure of failures) {
		console.error(`- ${failure}`);
	}

	process.exit(1);
}

console.log(
	`Extension package verification passed: ${BUILT_TARGETS.length} targets, ${releaseZips.length} zip file(s), ${engineArtifacts.length} engine artifact(s) checked.`,
);
