import { describe, expect, it } from 'vitest'
import { licenseParagraphs } from './license-text'

const words = (text: string) => text.replace(/\s+/g, ' ').trim()

describe('license texts as paragraphs that flow', () => {
  it('a paragraph ends at a blank line, and its line breaks become spaces', () => {
    const text = 'MIT License\n\nCopyright (c) 2026 A. Author\n\nPermission is hereby granted,\nfree of charge, to any person\n'
    expect(licenseParagraphs(text)).toEqual(['MIT License', 'Copyright (c) 2026 A. Author', 'Permission is hereby granted, free of charge, to any person'])
  })

  it('each list item is a paragraph, but a wrapped line that begins with «copyright notice» stays in its sentence', () => {
    const text = [
      'Redistribution and use in source and binary forms, with or without',
      'modification, are permitted provided that the following conditions are met:',
      '   * Redistributions of source code must retain the above',
      'copyright notice, this list of conditions and the following disclaimer.',
      '   * Redistributions in binary form must reproduce the above',
      'copyright notice.',
      '(INCLUDING NEGLIGENCE OR OTHERWISE) is not a list item.',
    ].join('\n')
    expect(licenseParagraphs(text)).toEqual([
      'Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:',
      '* Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.',
      '* Redistributions in binary form must reproduce the above copyright notice. (INCLUDING NEGLIGENCE OR OTHERWISE) is not a list item.',
    ])
  })

  it('several copyright lines in a row are one paragraph each', () => {
    const text = 'Copyright (c) 2015, Amit Chowdhury\nCopyright (c) 2018-2021, Kornel Lesinski\n(C) 2024 Trifecta Tech Foundation\n© 2018, Simonas Kazlauskas'
    expect(licenseParagraphs(text)).toHaveLength(4)
  })

  it('numbered and lettered clauses open a paragraph; a version number at the start of a line does not', () => {
    const text = 'Apache License\nVersion\n2.0, January 2004\n1. Definitions.\n(a) You must give\n(iii) and so on'
    expect(licenseParagraphs(text)).toEqual(['Apache License Version 2.0, January 2004', '1. Definitions.', '(a) You must give', '(iii) and so on'])
  })

  it('a Markdown heading and a rule stand alone', () => {
    const text = '# Vite core license\nVite is released under the MIT license:\n~~~~\nThe MIT License (MIT)\n------\nend'
    expect(licenseParagraphs(text)).toEqual(['# Vite core license', 'Vite is released under the MIT license:', '~~~~', 'The MIT License (MIT)', '------', 'end'])
  })

  it('no word is lost, added or moved', () => {
    const text = 'a  b\r\n\r\n* c\r\n  d\n\n\n# e\nCopyright (c) f\ng'
    expect(licenseParagraphs(text).join(' ')).toBe(words(text))
  })
})
