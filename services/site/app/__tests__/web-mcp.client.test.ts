import { expect, test, vi } from 'vitest'
import { installSiteWebMcpTools } from '../web-mcp.client.ts'

function createDocumentModelContext() {
	const toolNames = new Set<string>()
	return {
		toolNames,
		modelContext: {
			registerTool(tool: { name: string }, options?: { signal?: AbortSignal }) {
				if (toolNames.has(tool.name)) {
					throw new Error(`Duplicate tool name: ${tool.name}`)
				}
				toolNames.add(tool.name)
				options?.signal?.addEventListener('abort', () => {
					toolNames.delete(tool.name)
				})
			},
		},
	}
}

test('registers WebMCP tools on document.modelContext and reinstalls them', () => {
	const { modelContext, toolNames } = createDocumentModelContext()
	vi.stubGlobal('document', { modelContext })
	vi.stubGlobal('navigator', {})
	vi.stubGlobal('window', {})
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

	try {
		installSiteWebMcpTools()
		installSiteWebMcpTools()

		expect([...toolNames]).toEqual([
			'search_site_content',
			'get_current_page_context',
			'navigate_site',
		])
		expect(warn).not.toHaveBeenCalled()
	} finally {
		warn.mockRestore()
		vi.unstubAllGlobals()
	}
})
