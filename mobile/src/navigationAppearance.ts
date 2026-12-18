export function shouldUseNativeGlass(
  platform: string,
  glassAvailable: boolean,
  apiAvailable: boolean,
  reduceTransparency: boolean | undefined,
): boolean {
  return (
    platform === 'ios' &&
    glassAvailable &&
    apiAvailable &&
    reduceTransparency === false
  );
}
