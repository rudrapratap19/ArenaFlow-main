// Explicit dry-run input only. No hosted command handlers or network access.
export default {
  fetch() {
    return new Response("Unavailable", {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  },
};
