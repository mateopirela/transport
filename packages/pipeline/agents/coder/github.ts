export interface PullRequest {
  number: number;
  url: string;
}

/** Open a pull request through the REST API; the sandbox never sees the token. */
export async function createPullRequest(input: {
  owner: string;
  repo: string;
  head: string;
  base: string;
  title: string;
  body: string;
  token: string;
}): Promise<PullRequest> {
  const response = await fetch(`https://api.github.com/repos/${input.owner}/${input.repo}/pulls`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${input.token}`,
      accept: 'application/vnd.github+json',
      'content-type': 'application/json',
      'x-github-api-version': '2022-11-28',
    },
    body: JSON.stringify({
      title: input.title,
      body: input.body,
      head: input.head,
      base: input.base,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`GitHub API error ${String(response.status)}: ${await response.text()}`);
  }
  const data = (await response.json()) as { number: number; html_url: string };
  return { number: data.number, url: data.html_url };
}
