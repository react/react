let counter = 0;
const tags = new Map();

export function useTaggedFetcher(fetcher) {
  return async context => {
    counter += 1;
    const startedAt = counter;
    const answer = await fetcher(context);
    tags.set(answer, startedAt);
    return answer;
  };
}
