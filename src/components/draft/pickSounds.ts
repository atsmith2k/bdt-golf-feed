import { DRAFT_SOUNDS, soundUrl } from '@/lib/draftSounds';

/** Three rising notes: confirms the sound is on, and stands in for a clip that did not load. */
function chime(audio: AudioContext) {
  [392, 523.25, 783.99].forEach((frequency, i) => {
    const at = audio.currentTime + i * 0.16;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.type = 'triangle';
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0.0001, at);
    volume.gain.exponentialRampToValueAtTime(0.35, at + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.9);
    tone.connect(volume).connect(audio.destination);
    tone.start(at);
    tone.stop(at + 1);
  });
}

export interface PickSounds {
  play: (name: string) => void;
  close: () => void;
}

/**
 * Turn the sound on. Call it from a click: browsers allow sound only after
 * one. Every clip is loaded now, so a pick needs nothing from the network.
 */
export function openPickSounds(): PickSounds {
  const audio = new AudioContext();
  const clips = new Map<string, AudioBuffer>();
  let playing: AudioBufferSourceNode | null = null;
  chime(audio);

  const fetchClip = async (name: string) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(soundUrl(name));
        if (!res.ok) throw new Error(String(res.status));
        clips.set(name, await audio.decodeAudioData(await res.arrayBuffer()));
        return;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        if (audio.state === 'closed') return;
      }
    }
  };
  for (const name of DRAFT_SOUNDS) void fetchClip(name);

  return {
    play(name) {
      playing?.stop();
      playing = null;
      // A laptop that slept, or changed speakers, may have suspended it.
      if (audio.state === 'suspended') void audio.resume();
      const clip = clips.get(name);
      if (!clip) return chime(audio);
      playing = audio.createBufferSource();
      playing.buffer = clip;
      playing.connect(audio.destination);
      playing.start();
    },
    close: () => void audio.close(),
  };
}
