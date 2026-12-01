type TabCaptureController = { setFocusBehavior: (behavior: "focus-capturing-application") => void };

type TabDisplayMediaOptions = DisplayMediaStreamOptions & {
  controller?: TabCaptureController;
  monitorTypeSurfaces: "exclude";
  selfBrowserSurface: "exclude";
  surfaceSwitching: "exclude";
};

export const tabCaptureFailure = "Could not capture the tab. Choose a tab again or paste a screenshot.";

function waitForFrame(video: HTMLVideoElement, stream: MediaStream, track: MediaStreamTrack, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const ready = () => finish();
    const failed = () => finish(new Error(tabCaptureFailure));
    const aborted = () => finish(signal.reason);
    const deadline = setTimeout(failed, 8_000);

    function finish(error?: unknown) {
      clearTimeout(deadline);
      video.removeEventListener("loadeddata", ready);
      video.removeEventListener("error", failed);
      track.removeEventListener("ended", failed);
      signal.removeEventListener("abort", aborted);
      if (error === undefined) resolve();
      else reject(error);
    }

    video.addEventListener("loadeddata", ready);
    video.addEventListener("error", failed);
    track.addEventListener("ended", failed);
    signal.addEventListener("abort", aborted);
    if (signal.aborted) return aborted();
    if (track.readyState === "ended") return failed();
    video.srcObject = stream;
    void video.play().catch(failed);
  });
}

export async function captureBrowserTab(signal: AbortSignal): Promise<File> {
  signal.throwIfAborted();

  const video = document.createElement("video");
  const canvas = document.createElement("canvas");
  video.muted = true;
  video.playsInline = true;

  const Controller = (globalThis as typeof globalThis & { CaptureController?: new () => TabCaptureController }).CaptureController;
  const controller = Controller ? new Controller() : undefined;
  controller?.setFocusBehavior("focus-capturing-application");
  const options: TabDisplayMediaOptions = {
    video: { displaySurface: "browser" },
    audio: false,
    monitorTypeSurfaces: "exclude",
    selfBrowserSurface: "exclude",
    surfaceSwitching: "exclude",
    ...(controller ? { controller } : {}),
  };
  const stream = await navigator.mediaDevices.getDisplayMedia(options);

  try {
    signal.throwIfAborted();
    const [track] = stream.getVideoTracks();
    // Display preferences do not constrain the user's selection. Only read confirmed tab streams.
    if (track?.getSettings().displaySurface !== "browser") throw new Error("Choose a browser tab in the sharing picker.");

    await waitForFrame(video, stream, track, signal);
    signal.throwIfAborted();
    const { videoWidth, videoHeight } = video;
    if (!videoWidth || !videoHeight) throw new Error(tabCaptureFailure);

    const scale = Math.min(1, 2_000 / Math.max(videoWidth, videoHeight));
    canvas.width = Math.max(1, Math.round(videoWidth * scale));
    canvas.height = Math.max(1, Math.round(videoHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error(tabCaptureFailure);
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
  } finally {
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
  }

  const image = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.92));
  signal.throwIfAborted();
  if (!image) throw new Error(tabCaptureFailure);
  return new File([image], image.type === "image/png" ? "browser-tab.png" : "browser-tab.jpg", { type: image.type });
}
