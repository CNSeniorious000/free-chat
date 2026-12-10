import MarkdownIt from 'markdown-it'
import markdownItCjkFriendly from 'markdown-it-cjk-friendly'

// linkify-it 6, which markdown-it 15 ships, no longer links bare domains or URL auth by default
export const createMarkdownIt = (options: ConstructorParameters<typeof MarkdownIt>[0] = {}) => {
  const md = MarkdownIt(options).use(markdownItCjkFriendly)
  md.linkify?.set({ fuzzyLink: true, fuzzyEmail: true, fuzzyIP: false, urlAuth: true })
  return md
}
