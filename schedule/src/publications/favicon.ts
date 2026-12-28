/**
 * The site's icon inside an issued document (Issue #385). The
 * document is self-contained and is kept as issued, so it carries
 * the drawing itself instead of a URL. The same drawing as
 * assets/favicon/favicon.svg; a test holds the two together.
 */
const FAVICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="2" y="2" width="60" height="60" rx="13" fill="#1e3a5f"/><path fill="#fff" d="M30.2 18.04V21.95H46.79V18.04ZM23.64 16.1C22 18.48 18.71 21.57 15.88 23.38C16.6 24.19 17.65 25.82 18.16 26.74C21.43 24.46 25.1 20.96 27.58 17.73ZM28.74 27.49V31.37H38.8V43.23C38.8 43.74 38.6 43.88 37.98 43.88C37.37 43.91 35.09 43.91 33.16 43.81C33.7 45 34.24 46.77 34.41 47.96C37.44 47.96 39.62 47.89 41.08 47.28C42.57 46.67 42.98 45.51 42.98 43.33V31.37H47.67V27.49ZM24.93 23.51C22.72 27.39 18.98 31.33 15.51 33.75C16.33 34.6 17.72 36.43 18.3 37.28C19.22 36.53 20.13 35.68 21.09 34.77V48.09H25.17V30.21C26.53 28.51 27.78 26.74 28.8 25.01Z"/></svg>';

export const FAVICON_DATA_URI = `data:image/svg+xml,${encodeURIComponent(FAVICON_SVG)}`;
