/**
 * Category colours are the eight validated categorical slots. Each light step
 * has a dark-theme partner so chips stay legible on the dark surface.
 */
export const CATEGORY_SWATCHES = [
  { light: '#2a78d6', dark: '#3987e5', name: 'Blue' },
  { light: '#eb6834', dark: '#d95926', name: 'Orange' },
  { light: '#1baf7a', dark: '#199e70', name: 'Aqua' },
  { light: '#eda100', dark: '#c98500', name: 'Yellow' },
  { light: '#e87ba4', dark: '#d55181', name: 'Magenta' },
  { light: '#008300', dark: '#008300', name: 'Green' },
  { light: '#4a3aa7', dark: '#9085e9', name: 'Violet' },
  { light: '#e34948', dark: '#e66767', name: 'Red' },
] as const;

export const UNCATEGORISED_COLOUR = '#898781';

const darkByLight = new Map<string, string>(CATEGORY_SWATCHES.map((s) => [s.light, s.dark]));

/** The colour to draw for a stored category colour in the current theme. */
export function themedColour(stored: string, dark: boolean): string {
  return dark ? (darkByLight.get(stored.toLowerCase()) ?? stored) : stored;
}
