/**
 * Kliens és szerver által közösen használt korlátok.
 * (A szerver a MAX_ITEMS_LIMIT környezeti változóval ennél szigorúbb korlátot is beállíthat.)
 */
export const DEFAULT_MAX_ITEMS = 1000;
export const MAX_ITEMS_LIMIT = 5000;

/** Reddit-felhasználónév: 3–20 karakter, betű/szám/_/- */
export const USERNAME_RE = /^[A-Za-z0-9_-]{3,20}$/;
/** Subreddit-név: 2–21 karakter, betű/szám/_ */
export const SUBREDDIT_RE = /^[A-Za-z0-9_]{2,21}$/;
export const KEYWORD_MAX_LENGTH = 200;
