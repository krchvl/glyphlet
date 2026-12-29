export type ModelDownloadStart = {
	sourceLanguage: string;
	targetLanguage: string;
	operations: { operationId: string; modelId: string }[];
};
