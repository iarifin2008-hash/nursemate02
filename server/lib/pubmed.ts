export interface PubMedArticle {
  pmid: string;
  title: string;
  journal: string;
  pubdate: string;
  abstract: string;
  url: string;
}

function stripTags(input: string): string {
  return input
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCharCode(Number(dec)))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function extractFirstTag(xml: string, tag: string): string {
  const m = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return m ? stripTags(m[1]) : '';
}

function extractAbstract(articleXml: string): string {
  const matches = [...articleXml.matchAll(/<AbstractText(?:\s+Label="([^"]+)")?[^>]*>([\s\S]*?)<\/AbstractText>/gi)];
  if (!matches.length) return '';
  return matches
    .map((m) => {
      const label = m[1] ? `${m[1]}: ` : '';
      return `${label}${stripTags(m[2])}`;
    })
    .join(' ')
    .slice(0, 900);
}

async function fetchEsIds(term: string, limit: number): Promise<string[]> {
  const encoded = encodeURIComponent(term);
  const searchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&retmax=${limit}&sort=relevance&term=${encoded}`;
  const searchRes = await fetch(searchUrl, { signal: AbortSignal.timeout(7000) });
  if (!searchRes.ok) return [];
  const searchData = (await searchRes.json()) as {
    esearchresult?: { idlist?: string[] };
  };
  return searchData?.esearchresult?.idlist ?? [];
}

export async function searchPubMed(query: string, limit: number = 4): Promise<PubMedArticle[]> {
  try {
    const clean = query.replace(/[()[\]"]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!clean) return [];

    // Gunakan tanda kurung yang benar agar OR tidak meluaskan kueri ke seluruh artikel "clinical"
    let ids = await fetchEsIds(`(${clean}) AND (nursing[Title/Abstract] OR clinical[Title/Abstract])`, limit);
    if (!ids.length) {
      ids = await fetchEsIds(clean, limit);
    }
    if (!ids.length) return [];

    const efetchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&retmode=xml&id=${ids.join(',')}`;
    const efetchRes = await fetch(efetchUrl, { signal: AbortSignal.timeout(8000) });
    if (efetchRes.ok) {
      const xml = await efetchRes.text();
      const articleBlocks = xml.match(/<PubmedArticle>[\s\S]*?<\/PubmedArticle>/gi) ?? [];
      const articles: PubMedArticle[] = [];

      for (const block of articleBlocks) {
        const pmid = extractFirstTag(block, 'PMID');
        const title = extractFirstTag(block, 'ArticleTitle');
        if (!pmid || !title) continue;
        const journal =
          extractFirstTag(block, 'ISOAbbreviation') || extractFirstTag(block, 'Title') || 'PubMed';
        const pubYear = extractFirstTag(block, 'Year') || extractFirstTag(block, 'MedlineDate') || '';
        const abstract = extractAbstract(block);

        articles.push({
          pmid,
          title,
          journal,
          pubdate: pubYear,
          abstract,
          url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
        });
      }

      if (articles.length > 0) return articles;
    }

    // Cadangan esummary jika efetch gagal
    const summaryUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&retmode=json&id=${ids.join(',')}`;
    const summaryRes = await fetch(summaryUrl, { signal: AbortSignal.timeout(6000) });
    if (!summaryRes.ok) return [];
    const summaryData = (await summaryRes.json()) as {
      result?: Record<string, { title?: string; source?: string; pubdate?: string }>;
    };

    const resultMap = summaryData?.result ?? {};
    const fallbackArticles: PubMedArticle[] = [];
    for (const id of ids) {
      const entry = resultMap[id];
      if (!entry?.title) continue;
      fallbackArticles.push({
        pmid: id,
        title: stripTags(entry.title),
        journal: entry.source ?? 'PubMed',
        pubdate: entry.pubdate ?? '',
        abstract: '',
        url: `https://pubmed.ncbi.nlm.nih.gov/${id}/`,
      });
    }
    return fallbackArticles;
  } catch {
    return [];
  }
}
