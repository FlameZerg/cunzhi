import hljs from 'highlight.js'
import MarkdownIt from 'markdown-it'

// 解析器和全部语言包只在 Markdown 请求的工作线程中加载。
const markdown = new MarkdownIt({
  // 消息中的原始 HTML 按文本展示，避免标签和样式影响弹窗操作区。
  html: false,
  breaks: true,
  linkify: true,
  typographer: true,
  quotes: '""\'\'',
  highlight(code, language) {
    if (!language || !hljs.getLanguage(language))
      return ''
    try {
      return hljs.highlight(code, { language }).value
    }
    catch {
      // 返回空串交由 MarkdownIt 转义原始代码，保留可复制内容。
      console.warn('代码高亮失败，已保留原始代码')
      return ''
    }
  },
})

// 普通链接和自动识别的外链都经过 link_open，保持原来的禁用行为。
markdown.renderer.rules.link_open = (tokens, index, options, env, renderer) => {
  const href = tokens[index].attrGet('href')
  if (href && /^https?:\/\//i.test(href))
    return '<a aria-disabled="true" title="外部链接已禁用: ' + markdown.utils.escapeHtml(href) + '">'
  return renderer.renderToken(tokens, index, options)
}

// 同时覆盖围栏代码块和缩进代码块，页面只需监听一次点击事件。
const copyButton = '<button type="button" class="copy-button" aria-label="复制代码" title="复制代码"><span class="i-carbon-copy"></span></button>'
for (const rule of ['fence', 'code_block']) {
  const render = markdown.renderer.rules[rule]!
  markdown.renderer.rules[rule] = (...args) => render(...args).replace('</pre>', copyButton + '</pre>')
}

self.onmessage = (event: MessageEvent<string>) => {
  // 抛出的异常交由页面的错误处理器报告，原文一直保留在页面中。
  self.postMessage(markdown.render(event.data))
}
