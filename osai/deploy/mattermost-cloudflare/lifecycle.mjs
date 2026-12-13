// What the Durable Object may do with its one Mattermost container. Releases
// are paused explicitly: the Worker never replaces a running container.
//   maintenance: OSAI_MM_MAINTENANCE is "1" (the release pause)
//   running: the container reports running
//   stored: the image release recorded when this container was started
//   release: this Worker's imageRelease
export function lifecycleStep({ maintenance, running, stored, release }) {
  if (maintenance) return running ? "stop" : "stopped";
  if (!running) return "start";
  // A container started by another release (or before releases were
  // recorded) must be stopped by a pause first: fail closed, never overlap.
  return stored === release ? "serve" : "mismatch";
}
