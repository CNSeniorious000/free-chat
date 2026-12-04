export async function startRecording(signal: AbortSignal) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  const releaseTracks = () => stream.getTracks().forEach(track => track.stop())
  try {
    signal.throwIfAborted()
    const recorder = new MediaRecorder(stream)
    const chunks: BlobPart[] = []
    const stop = () => {
      if (recorder.state !== 'inactive') recorder.stop()
    }
    const cancel = () => {
      stop()
      releaseTracks()
    }
    const result = new Promise<Blob | Error>((resolve) => {
      recorder.addEventListener('dataavailable', event => chunks.push(event.data))
      recorder.addEventListener('error', () => resolve(new Error('Audio recording failed')))
      recorder.addEventListener('stop', () => {
        signal.removeEventListener('abort', cancel)
        releaseTracks()
        resolve(new Blob(chunks, { type: 'audio/webm' }))
      }, { once: true })
    })

    recorder.start()
    signal.addEventListener('abort', cancel, { once: true })
    return async() => {
      signal.throwIfAborted()
      stop()
      const blob = await result
      signal.throwIfAborted()
      if (blob instanceof Error) throw blob
      return blob
    }
  } catch(error) {
    releaseTracks()
    throw error
  }
}
