/** Web Crypto randomness is also available on a phone using the local HTTP stack. */
export function newPostIntent() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
}
