import { useEffect, useState } from 'react'
import { analyzeImage } from '../../../play/index.ts'
import type { ImageContrast } from './tableBackgroundPref.ts'

export function useImageContrast(imageUrl: string): ImageContrast {
  const [result, setResult] = useState<{
    url: string
    contrast: ImageContrast
  } | null>(null)

  useEffect(() => {
    let cancelled = false
    analyzeImage(imageUrl).then(
      (palette) => {
        if (cancelled) return
        setResult({
          url: imageUrl,
          contrast: {
            status: 'ready',
            sampledHex: palette.sampledHex,
            contrastHex: palette.contrastHex,
          },
        })
      },
      () => {
        if (cancelled) return
        setResult({ url: imageUrl, contrast: { status: 'failed' } })
      },
    )
    return () => {
      cancelled = true
    }
  }, [imageUrl])

  if (result?.url !== imageUrl) return { status: 'loading' }
  return result.contrast
}
