export type { ValidatedRequestMessage } from './requests';
export type { ValidatedEventMessage } from './events';

export { validateProtocolError } from './common';
export { validateRequestMessage, validateTabFrameFields } from './requests';
export { validateEventMessage } from './events';
export { validateResponseData, validateResponseMessage } from './responses';
