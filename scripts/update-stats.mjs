// Fetches lifetime GitHub contribution totals and writes stats.json.
// Only counts are stored: no repository names, links, or other identifiers.
import { writeFileSync } from "node:fs";

const login = process.env.GH_LOGIN;
const token = process.env.STATS_TOKEN || process.env.GITHUB_TOKEN;
if (!login || !token) {
  console.error("GH_LOGIN and a token (STATS_TOKEN or GITHUB_TOKEN) are required.");
  process.exit(1);
}

async function gql(query, variables) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "stats-updater",
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`GraphQL HTTP ${res.status}`);
  const json = await res.json();
  if (json.errors) throw new Error(JSON.stringify(json.errors));
  return json.data;
}

const created = await gql(
  `query($login:String!){ user(login:$login){ createdAt } }`,
  { login }
);
const startYear = new Date(created.user.createdAt).getUTCFullYear();
const now = new Date();

const yearQuery = `
  query($login:String!, $from:DateTime!, $to:DateTime!){
    user(login:$login){
      contributionsCollection(from:$from, to:$to){
        totalCommitContributions
        totalPullRequestContributions
        contributionCalendar { totalContributions }
      }
    }
  }`;

let commits = 0, pullRequests = 0, contributions = 0;
for (let y = startYear; y <= now.getUTCFullYear(); y++) {
  const from = new Date(Date.UTC(y, 0, 1));
  const to = y === now.getUTCFullYear() ? now : new Date(Date.UTC(y, 11, 31, 23, 59, 59));
  const data = await gql(yearQuery, { login, from: from.toISOString(), to: to.toISOString() });
  const c = data.user.contributionsCollection;
  commits += c.totalCommitContributions;
  pullRequests += c.totalPullRequestContributions;
  contributions += c.contributionCalendar.totalContributions;
}

// GraphQL puts private activity in a "restricted" bucket and reports 0 commits/PRs for it.
// The search API counts them when the token can see private repos (STATS_TOKEN with repo scope).
async function searchCount(path, q) {
  const res = await fetch(`https://api.github.com/search/${path}?per_page=1&q=${encodeURIComponent(q)}`, {
    headers: { Authorization: `Bearer ${token}`, "User-Agent": "stats-updater", Accept: "application/vnd.github+json" },
  });
  if (!res.ok) throw new Error(`Search HTTP ${res.status}`);
  return (await res.json()).total_count;
}
if (process.env.STATS_TOKEN) {
  commits = Math.max(commits, await searchCount("commits", `author:${login}`));
  pullRequests = Math.max(pullRequests, await searchCount("issues", `author:${login} type:pr`));
}

writeFileSync(
  "stats.json",
  JSON.stringify({ commits, pullRequests, contributions, updated: now.toISOString() }, null, 2) + "\n"
);
console.log("Updated stats.json:", { commits, pullRequests, contributions });
