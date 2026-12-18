import { useEffect, useRef } from 'react'
import eq2 from '../assets/backgrounds/eq2-1920.jpg'
import equalizer from '../assets/backgrounds/equalizer.jpg'
import hands from '../assets/backgrounds/hands.png'
import { loadImage } from '../utils/loadImage'

// The pictures, in the order they appear.
// To add one: put the file in src/assets/backgrounds, import it above and add it to this list.
// Keep pictures about 1920 pixels wide: much bigger ones use a lot of phone memory.
const IMAGES = [equalizer, hands, eq2]

// A new picture starts every 6 seconds, as in EMS.
const SECONDS_PER_IMAGE = 6

// How each picture moves, copied from EMS (auth/slider/css/style3.css),
// in seconds from the moment that picture starts:
//   0 → 2.88s   fade in while zooming in a little
//   → 6.12s     stay, zooming in very slowly (the next picture starts at 6s)
//   → 7.92s     slide up and fade out
//   → 9s        finish moving up, invisible until its turn comes again
const MOVES = [
  { second: 0, opacity: 0, transform: 'scale(1)', easing: 'ease-in' },
  { second: 2.88, opacity: 1, transform: 'scale(1.05)', easing: 'ease-out' },
  { second: 6.12, opacity: 1, transform: 'scale(1.1)' },
  { second: 7.92, opacity: 0, transform: 'scale(1.1) translateY(-20%)' },
  { second: 9, opacity: 0, transform: 'scale(1.1) translateY(-100%)' },
]

type Props = {
  // Called once the first picture has loaded and the slideshow has started.
  onReady?: () => void
}

// Full-screen background that cycles through IMAGES, with the EMS dot pattern on top.
function BackgroundSlideshow({ onReady }: Props) {
  const slidesRef = useRef<(HTMLDivElement | null)[]>([])

  useEffect(() => {
    let cancelled = false
    let animations: (Animation | undefined)[] = []

    // Wait until the first picture has loaded, so it fades in complete instead of half-drawn.
    loadImage(IMAGES[0]).then(() => {
      if (cancelled) return // the page closed while we were waiting
      onReady?.()

      // With one picture there's nothing to cycle. Phones with "reduce motion" switched on
      // also get a still first picture (see BackgroundSlideshow.css).
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      if (IMAGES.length < 2 || reduceMotion) return

      // One full loop: every picture gets its 6-second turn.
      const loopSeconds = IMAGES.length * SECONDS_PER_IMAGE
      // Turn the seconds above into positions within the loop (0 = start, 1 = end).
      const keyframes: Keyframe[] = [
        ...MOVES.map(({ second, ...style }) => ({ ...style, offset: second / loopSeconds })),
        { opacity: 0, transform: 'scale(1.1) translateY(-100%)', offset: 1 },
      ]

      // Every picture runs the same movement, each starting 6 seconds after the one before.
      animations = slidesRef.current.map((slide, index) =>
        slide?.animate(keyframes, {
          duration: loopSeconds * 1000,
          delay: index * SECONDS_PER_IMAGE * 1000,
          iterations: Infinity,
        }),
      )
    })

    // Stop everything when the login page closes.
    return () => {
      cancelled = true
      animations.forEach((animation) => animation?.cancel())
    }
  }, [onReady])

  return (
    <div className={IMAGES.length < 2 ? 'slideshow slideshow-still' : 'slideshow'} aria-hidden="true">
      {IMAGES.map((image, index) => (
        <div
          key={image}
          ref={(element) => {
            slidesRef.current[index] = element
          }}
          className="slideshow-slide"
          style={{ backgroundImage: `url(${image})` }}
        />
      ))}
    </div>
  )
}

export default BackgroundSlideshow
