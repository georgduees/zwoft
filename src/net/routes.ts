// The routes for pages outside the cart: the shared tracks (server/tracks.mjs).

import { TRACKS, along, gradeAt, profile, trackOf, type Track } from '../../server/tracks.mjs';

export type Route = Track;
export const ROUTES = TRACKS;
export const routeOf = trackOf;
export { along, gradeAt, profile };
