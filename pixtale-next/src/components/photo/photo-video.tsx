"use client"

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject, type SyntheticEvent } from "react"
import { useLocale } from "next-intl"
import { LoaderCircle, Play } from "lucide-react"
import { BufferingIndicator, PlayButton } from "@videojs/react"
import { I18nProvider } from "@videojs/react/i18n"
import "@videojs/react/i18n/locales/zh/register"
import { Video, VideoPlayer, VideoSkin, usePlayer } from "@videojs/react/video"
import { useController, useLightboxState, type ContainerRect, type GenericSlide } from "yet-another-react-lightbox"
import { useSrcAfterAnimation } from "@/hooks/use-src-after-animation"
import { useTapAction } from "@/hooks/use-tap-action"
import { getThumbHashUrl } from "@/lib/thumb-hash"
import { type PhotoVo } from "@/server/entity/vo/photo"
import { usePhotoStore } from "@/store/photo-store"

export type VideoSlide = GenericSlide & Pick<PhotoVo, "downloadUrl"> & {
  type: "video"
  photoId: string
  src: string
  // poster 先用缩图，列表里通常已经缓存过。
  poster: string
  // preview 是高清封面，加载完成后再盖到缩图上面。
  preview: string
  thumbnail: string
  thumbHash: string
  alt: string
  width?: number
  height?: number
}

declare module "yet-another-react-lightbox" {
  interface SlideTypes {
    video: VideoSlide
  }
}

// 中间播放按钮只负责开始播放，同一次点击不把控制条唤出来。
function CenterPlayButton({ videoRef, failed }: { videoRef: RefObject<HTMLVideoElement | null>; failed: boolean }) {
  const toggleControls = usePlayer((state) => state.toggleControls)
  const playerError = usePlayer((state) => state.error)
  const dismissError = usePlayer((state) => state.dismissError)

  // 原生视频出错时，用中间按钮处理重试，避免默认错误弹窗拦住点击。
  useEffect(() => {
    if (failed && playerError) dismissError?.()
  }, [failed, playerError, dismissError])

  // 暂停时开始播放并收起控制条，播放中则暂停。
  function togglePlayback() {
    const video = videoRef.current
    if (!video) {
      return
    }
    if (video.paused || video.error || video.networkState === video.NETWORK_NO_SOURCE) {
      void video.play().catch(() => {})
      toggleControls?.(false)
      return
    }
    video.pause()
  }

  const playTap = useTapAction(togglePlayback)

  // 挡住冒泡，避免这次点击被播放器当成显示控制条。
  function stopControlGesture(event: SyntheticEvent) {
    event.stopPropagation()
  }

  return (
    <PlayButton
      className="photo-video-start absolute left-1/2 top-1/2 z-10 flex h-20 w-20 -translate-x-1/2 -translate-y-1/2 items-center justify-center bg-transparent text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
      render={(props) => (
        <button
          {...props}
          onPointerDown={(event) => {
            stopControlGesture(event)
            props.onPointerDown?.(event)
          }}
          onPointerMove={stopControlGesture}
          onPointerUp={(event) => {
            stopControlGesture(event)
            playTap.onPointerUp(event)
          }}
          onClick={(event) => {
            stopControlGesture(event)
            playTap.onClick(event)
          }}
        >
          <Play className="ml-1.5 h-10 md:h-12 w-10 md:w-12 drop-shadow-md" fill="currentColor" aria-hidden="true" />
        </button>
      )}
    />
  )
}

// 当前项在切换动画结束后创建播放器，切走时等动画结束再销毁。
export default function PhotoVideo({ slide, rect, active, offset }: {
  slide: VideoSlide
  rect: ContainerRect
  active: boolean
  // offset 是相对当前项的距离，只有 -1、0、1 使用预览封面。
  offset: number
}) {
  const locale = useLocale()
  // videoMuted 从照片 store 读取，所有视频共享并持久化该开关状态。
  const videoMuted = usePhotoStore((state) => state.videoMuted)
  // previewCover 是已缓存的预览封面。滑动动画结束后才盖到缩略图上。
  const previewCover = useSrcAfterAnimation(usePhotoStore((state) => {
    if (Math.abs(offset) > 1 || !slide.preview) {
      return undefined
    }
    const cachedSrc = state.photoCache.get(slide.photoId)
    return cachedSrc === slide.preview ? cachedSrc : undefined
  }))
  // 读取图库动画状态和实际轮播容器，用于判断画面是否已经停止移动。
  const { animation } = useLightboxState()
  const { containerRef } = useController()
  // prepared 为 true 时挂载播放器，切走后仍保持到动画结束。
  const [prepared, setPrepared] = useState(false)
  // failedSrc 记录失败的视频源，确保播放过的视频出错时也会重新显示中间按钮。
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const failed = failedSrc === slide.src
  // videoRef 保存原生视频，切走和关闭详情时停止播放及下载。
  const videoRef = useRef<HTMLVideoElement>(null)
  // 有效导航动画等待结束，回弹动画不触发播放器重建。
  const changing = Boolean(animation?.increment && animation.duration)
  // poster 优先用高清封面，未加载完时沿用缩图。
  const poster = previewCover || slide.poster
  // 缩图尚未绘出时，用模糊图盖住播放器黑底。
  const blurCover = useMemo(() => getThumbHashUrl(slide.thumbHash), [slide.thumbHash])
  // 按视频比例铺满查看器的一个维度，不额外添加边距。
  const ratio = slide.width && slide.height ? slide.width / slide.height : 16 / 9
  const width = Math.min(rect.width, rect.height * ratio)
  const height = width / ratio

  // 图库状态计时器可能提前结束，挂载和销毁都等到轮播动画真正结束。
  useEffect(() => {
    let cancelled = false
    let frame = 0
    const wantPlayer = active && !changing
    const animations = containerRef.current?.querySelector(".yarl__carousel")?.getAnimations() ?? []

    // 切换已开始但浏览器动画还没挂上时，先保持当前播放器。
    if (changing && animations.length === 0) {
      return () => {
        cancelled = true
      }
    }

    Promise.allSettled(animations.map(item => item.finished)).then(() => {
      if (cancelled) {
        return
      }

      // 等下一帧再实例化或销毁，避免和动画最后一帧抢主线程。
      frame = requestAnimationFrame(() => {
        if (!cancelled) setPrepared(wantPlayer)
      })
    })

    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
    }
  }, [active, changing, animation, slide.src, containerRef])

  // React 管理播放器挂载，清理时释放原生视频的资源。
  useLayoutEffect(() => {
    const video = videoRef.current
    if (!video) {
      return
    }

    const play = video.play.bind(video)
    // 静音按钮触发原生 volumechange，由照片 store 持久化偏好。
    const syncMutedPreference = () => {
      usePhotoStore.getState().setVideoMuted(video.muted)
    }
    video.addEventListener("volumechange", syncMutedPreference)

    // 切页时拦住误触，媒体出错后换一个请求 URL，避开浏览器缓存的失败请求。
    video.play = () => {
      if (!active || changing) {
        return Promise.resolve()
      }
      if (video.error || video.networkState === video.NETWORK_NO_SOURCE) {
        const retryUrl = new URL(slide.src, window.location.href)
        retryUrl.searchParams.set("_video_retry", String(Date.now()))
        video.src = retryUrl.href
      }
      return play()
    }

    if (!active || changing) {
      video.pause()
    }

    return () => {
      video.removeEventListener("volumechange", syncMutedPreference)
      video.play = play
      video.pause()
      // 提交结束后仅清理已移除的节点，兼容开发模式重复挂载 effect。
      queueMicrotask(() => {
        if (!video.isConnected) {
          video.removeAttribute("src")
          video.load()
        }
      })
    }
  }, [prepared, slide.src, active, changing])

  // Zustand 偏好变化时同步到当前原生视频，让播放器控件保持一致。
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = videoMuted
    }
  }, [prepared, videoMuted])

  // 画面允许图库拖动；控件和播放器全屏时的操作交给 Video.js。
  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    const target = event.target as Element
    const control = target.closest("[data-interactive], button, input, [role='slider'], [role='menu'], [role='dialog']")
    if (
      (document.fullscreenElement && event.currentTarget.contains(document.fullscreenElement)) ||
      (control && event.currentTarget.contains(control))
    ) {
      event.stopPropagation()
    }
  }

  // 播放器内的按键交给控件处理，Esc 在非全屏时仍可关闭详情。
  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (
      event.key !== "Escape" ||
      (document.fullscreenElement && event.currentTarget.contains(document.fullscreenElement))
    ) {
      event.stopPropagation()
    }
  }

  return (
    <div
      className="photo-video relative shrink-0 overflow-hidden"
      style={{ width, height }}
      data-playback-failed={failed ? "" : undefined}
      onPointerDown={handlePointerDown}
      onKeyDown={handleKeyDown}
    >
      {blurCover && (
        <img
          src={blurCover}
          alt=""
          draggable={false}
          className="photo-video-cover pointer-events-none absolute inset-0 z-[1] h-full w-full scale-110 select-none object-cover blur-sm"
          aria-hidden
          onError={(event) => {
            event.currentTarget.style.display = "none"
          }}
        />
      )}
      {slide.poster && (
        <img
          crossOrigin="anonymous"
          src={slide.poster}
          alt=""
          draggable={false}
          className="photo-video-cover pointer-events-none absolute inset-0 z-[1] h-full w-full select-none object-contain"
          aria-hidden
          onError={(event) => {
            event.currentTarget.style.display = "none"
          }}
        />
      )}
      {previewCover && previewCover !== slide.poster && (
        <img
          crossOrigin="anonymous"
          src={previewCover}
          alt={slide.alt}
          draggable={false}
          className="photo-video-cover pointer-events-none absolute inset-0 z-[1] h-full w-full select-none object-contain"
          onError={(event) => {
            event.currentTarget.style.display = "none"
          }}
        />
      )}
      <span className="photo-video-cover-play photo-video-start pointer-events-none absolute left-1/2 top-1/2 z-10 flex h-20 w-20 -translate-x-1/2 -translate-y-1/2 items-center justify-center bg-transparent text-white" aria-hidden="true">
        <Play className="ml-1.5 h-10 md:h-12 w-10 md:w-12 drop-shadow-md" fill="currentColor" aria-hidden="true" />
      </span>
      {prepared && (
        <I18nProvider locale={locale === "zh" ? "zh" : "en"}>
          <VideoPlayer poster={poster}>
            <VideoSkin className="absolute inset-0 h-full w-full">
              <Video
                ref={videoRef}
                src={slide.src}
                poster={poster}
                preload="metadata"
                loop
                playsInline
                aria-label={slide.alt}
                onError={() => setFailedSrc(slide.src)}
                onPlaying={() => setFailedSrc(null)}
              />
              <CenterPlayButton videoRef={videoRef} failed={failed} />
              <BufferingIndicator className="photo-video-buffering pointer-events-none absolute inset-0 z-30 hidden items-center justify-center data-[visible]:flex">
                <LoaderCircle className="h-6 w-6 animate-spin text-white drop-shadow-md" aria-hidden="true" />
              </BufferingIndicator>
            </VideoSkin>
          </VideoPlayer>
        </I18nProvider>
      )}
    </div>
  )
}
