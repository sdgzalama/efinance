// Loads a picture in the background and finishes once it's ready to show on screen.
// It also finishes if the picture fails to load, so a page waiting on it never gets stuck.
export function loadImage(src: string): Promise<void> {
  const image = new Image()
  image.src = src
  return image.decode().catch(() => undefined)
}
