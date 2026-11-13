// Conversation content deliberately does not depend on the interface locale.
const mockResponse =
  "Thanks for sharing that with me.\n\nThis is a local demo response, not an AI-generated reply. For now, we can try out this space together.";

export function getMockResponse(signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Request cancelled", "AbortError"));
      return;
    }
    const cancel = () => {
      clearTimeout(timer);
      reject(new DOMException("Request cancelled", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve(mockResponse);
    }, 1000);
    signal.addEventListener("abort", cancel, { once: true });
  });
}
