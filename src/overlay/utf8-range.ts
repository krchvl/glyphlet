// The engine reports per-sentence ranges as UTF-8 byte offsets into the original and the
// translated text (bergamot.md §16), while JavaScript strings are UTF-16, so every range has
// to be converted before it can index a string.

export type Utf16Range = {
	readonly start: number;
	readonly end: number;
};

export type Utf8OffsetMap = {
	readonly byteLength: number;
	utf16Index(byteOffset: number): number | null;
};

const NO_MAPPING = -1;

export function createUtf8OffsetMap(text: string): Utf8OffsetMap {
	const bytes = new TextEncoder().encode(text);
	const map = new Int32Array(bytes.length + 1).fill(NO_MAPPING);

	let utf16Index = 0;
	let byteIndex = 0;

	while (byteIndex <= bytes.length) {
		map[byteIndex] = utf16Index;

		if (byteIndex === bytes.length) {
			break;
		}

		const sequenceLength = utf8SequenceLength(bytes[byteIndex] ?? 0);

		for (let inner = 1; inner < sequenceLength; inner += 1) {
			map[byteIndex + inner] = NO_MAPPING;
		}

		byteIndex += sequenceLength;
		utf16Index += sequenceLength <= 3 ? 1 : 2;
	}

	return {
		byteLength: bytes.length,
		utf16Index: (byteOffset: number) => {
			if (!Number.isInteger(byteOffset) || byteOffset < 0 || byteOffset > bytes.length) {
				return null;
			}

			const mapped = map[byteOffset] ?? NO_MAPPING;

			return mapped === NO_MAPPING ? null : mapped;
		},
	};
}

export function utf16RangeForByteRange(
	map: Utf8OffsetMap,
	begin: number,
	end: number,
): Utf16Range | null {
	const start = map.utf16Index(begin);
	const rangeEnd = map.utf16Index(end);

	if (start === null || rangeEnd === null || rangeEnd < start) {
		return null;
	}

	return { start, end: rangeEnd };
}

function utf8SequenceLength(lead: number): number {
	if (lead < 0x80) {
		return 1;
	}

	if (lead < 0xe0) {
		return 2;
	}

	if (lead < 0xf0) {
		return 3;
	}

	return 4;
}
