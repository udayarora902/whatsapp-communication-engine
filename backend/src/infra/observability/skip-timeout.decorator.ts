import { SetMetadata } from '@nestjs/common';

export const SKIP_TIMEOUT_KEY = 'skipRequestTimeout';

// Marks streaming downloads, long uploads and similar handlers that must not be cut off by the
// global request timeout.
export const SkipTimeout = () => SetMetadata(SKIP_TIMEOUT_KEY, true);
