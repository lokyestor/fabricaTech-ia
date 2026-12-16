//! Pure deterministic recipe for a Web review page. No paths, browser,
//! filesystem, subprocesses, networking, or caller-provided HTML.
use super::{valid_project_id, validate, WorkspaceError};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fmt::Write as _;

const MAX_ROWS: usize = 100;
const MAX_LINE: usize = 8000;
pub const MAX_RECIPE_BYTES: usize = 40 * 1024;
pub const MAX_HTML_BYTES: usize = 128 * 1024;

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Source {
    schema: u8,
    project_id: String,
    revision: u64,
    name: String,
    requirements: Vec<Requirement>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Requirement {
    line: usize,
    text: String,
}

pub struct WebRevision {
    source: Source,
    source_json: Vec<u8>,
    html: Vec<u8>,
}

impl WebRevision {
    pub fn revision(&self) -> u64 { self.source.revision }
    pub fn project_id(&self) -> &str { &self.source.project_id }
    pub fn source_json(&self) -> &[u8] { &self.source_json }
    pub fn html(&self) -> &[u8] { &self.html }
    pub fn html_sha256(&self) -> String { format!("{:x}", Sha256::digest(&self.html)) }
}

fn single_line(value: &str, max: usize) -> bool {
    !value.is_empty() && value.trim() == value && value.encode_utf16().count() <= max
        && !value.chars().any(|c| c.is_control() || matches!(c,
            '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{2028}' | '\u{2029}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
}

fn escape(out: &mut String, value: &str) {
    for c in value.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(c),
        }
    }
}

fn build(source: Source) -> Result<WebRevision, WorkspaceError> {
    if source.schema != 1 || !valid_project_id(&source.project_id)
        || !(1..=9_007_199_254_740_991).contains(&source.revision)
        || !single_line(&source.name, 100) || source.requirements.is_empty()
        || source.requirements.len() > MAX_ROWS
    {
        return Err(WorkspaceError::Invalid);
    }
    let mut previous = 0;
    let mut remaining = MAX_LINE;
    for row in &source.requirements {
        if row.line <= previous || row.line > MAX_LINE || !single_line(&row.text, remaining) {
            return Err(WorkspaceError::Invalid);
        }
        previous = row.line;
        remaining -= row.text.encode_utf16().count();
    }
    let source_json = serde_json::to_vec(&source).map_err(|_| WorkspaceError::Invalid)?;
    if source_json.len() > MAX_RECIPE_BYTES {
        return Err(WorkspaceError::TooLarge);
    }
    let mut html = String::from("<!doctype html>\n<html lang=\"es\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; base-uri 'none'; form-action 'none'\">\n<title>");
    escape(&mut html, &source.name);
    html.push_str("</title></head><body><main><h1>");
    escape(&mut html, &source.name);
    write!(html, "</h1><p>Revisión {} de la definición.</p><p>Lista local de revisión. No implementa los requisitos.</p><ul>\n", source.revision).unwrap();
    for row in &source.requirements {
        write!(html, "<li><label><input type=\"checkbox\"> <strong>REQ-R{}-L{}</strong>: ", source.revision, row.line).unwrap();
        escape(&mut html, &row.text);
        html.push_str("</label></li>\n");
    }
    html.push_str("</ul></main></body></html>\n");
    if html.len() > MAX_HTML_BYTES {
        return Err(WorkspaceError::TooLarge);
    }
    Ok(WebRevision { source, source_json, html: html.into_bytes() })
}

/// A caller must obtain current human confirmation before providing the
/// snapshot and selected rows; the snapshot hash is integrity, not authority.
pub fn from_confirmed_snapshot(
    project_id: &str,
    approved_revision: u64,
    snapshot: &str,
    lines: &[usize],
) -> Result<WebRevision, WorkspaceError> {
    let payload = validate(snapshot)?.payload;
    if payload.source_id != project_id || payload.source_revision != approved_revision
        || payload.brief.platform != "Web" || !(1..=MAX_ROWS).contains(&lines.len())
        || lines.windows(2).any(|w| w[0] >= w[1])
    {
        return Err(WorkspaceError::Invalid);
    }
    let normalized = payload.brief.requirements.replace("\r\n", "\n").replace('\r', "\n");
    let candidates: Vec<_> = normalized.split('\n')
        .enumerate().filter_map(|(i, raw)| {
            let text = raw.trim_matches(|ch: char| {
                (ch.is_whitespace() && ch != '\u{0085}') || ch == '\u{feff}'
            });
            (!text.is_empty()).then_some((i + 1, text))
        }).collect();
    if candidates.len() > MAX_ROWS {
        return Err(WorkspaceError::Invalid);
    }
    let requirements = lines.iter().map(|&line| {
        let index = candidates.binary_search_by_key(&line, |&(row, _)| row)
            .map_err(|_| WorkspaceError::Invalid)?;
        Ok(Requirement { line, text: candidates[index].1.to_string() })
    }).collect::<Result<Vec<_>, WorkspaceError>>()?;
    build(Source {
        schema: 1, project_id: payload.source_id, revision: payload.source_revision,
        name: payload.brief.name, requirements,
    })
}

/// Read back only the bounded canonical recipe, recompute its HTML, and
/// never treat embedded content as HTML or as a current user approval.
pub fn rebuild(source_json: &[u8]) -> Result<WebRevision, WorkspaceError> {
    if source_json.len() > MAX_RECIPE_BYTES { return Err(WorkspaceError::TooLarge); }
    let value = serde_json::from_slice(source_json).map_err(|_| WorkspaceError::Invalid)?;
    let result = build(value)?;
    if result.source_json() != source_json { return Err(WorkspaceError::Integrity); }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Brief, Envelope, Payload, KIND};

    const ID: &str = "local-12345678-1234-1234-1234-123456789012";

    fn snapshot(revision: u64, stamp: &str, platform: &str, requirements: &str) -> String {
        let payload = Payload {
            schema: 1, source_id: ID.to_string(), source_revision: revision, saved_at: stamp.to_string(),
            brief: Brief { name: "Catálogo & más".to_string(), idea: "NO EXPORTAR IDEA".to_string(),
                audience: "NO EXPORTAR PÚBLICO".to_string(), platform: platform.to_string(),
                requirements: requirements.to_string(), requirements_origin: None },
        };
        let sha256 = format!("{:x}", Sha256::digest(serde_json::to_vec(&payload).unwrap()));
        serde_json::to_string(&Envelope { kind: KIND.to_string(), payload, sha256 }).unwrap()
    }

    #[test]
    fn escapes_selected_text_and_rebuilds_without_the_private_brief() {
        let raw = snapshot(2, "2026-12-16T15:00:00.000Z", "Web",
            "Línea privada no elegida\r\n\r\nMostrar <script>&\"' catálogo");
        let doc = from_confirmed_snapshot(ID, 2, &raw, &[3]).unwrap();
        let html = std::str::from_utf8(doc.html()).unwrap();
        assert!(html.contains("REQ-R2-L3"));
        assert!(html.contains("&lt;script&gt;&amp;&quot;&#39;"));
        assert!(!html.contains("<script>"));
        assert!(html.contains("default-src 'none'"));
        for text in ["Línea privada", "NO EXPORTAR", "savedAt"] {
            assert!(!html.contains(text));
            assert!(!std::str::from_utf8(doc.source_json()).unwrap().contains(text));
        }
        let rebuilt = rebuild(doc.source_json()).unwrap();
        assert_eq!(rebuilt.html(), doc.html());
        assert_eq!(rebuilt.html_sha256(), doc.html_sha256());
    }

    #[test]
    fn rejects_stale_or_non_web_inputs_and_ambiguous_selections() {
        let raw = snapshot(7, "2026-12-16T15:00:00.000Z", "Web", "Uno\n\nDos");
        for lines in [&[][..], &[2], &[3, 1], &[1, 1], &[8001]] {
            assert!(from_confirmed_snapshot(ID, 7, &raw, lines).is_err());
        }
        assert!(from_confirmed_snapshot(ID, 6, &raw, &[1]).is_err());
        assert!(from_confirmed_snapshot("otro", 7, &raw, &[1]).is_err());
        assert!(from_confirmed_snapshot(ID, 7, &snapshot(7, "2026-12-16T15:00:00.000Z", "Móvil", "Uno"), &[1]).is_err());
        let result = from_confirmed_snapshot(ID, 7, &raw, &[3]).unwrap();
        let mut altered = result.source_json().to_vec();
        altered.push(b' ');
        assert!(matches!(rebuild(&altered), Err(WorkspaceError::Integrity)));
    }

    #[test]
    fn revisions_differ_but_creation_time_is_not_part_of_the_output() {
        let create = |r, date, words| {
            from_confirmed_snapshot(ID, r, &snapshot(r, date, "Web", words), &[1]).unwrap()
        };
        let a = create(1, "2026-12-16T15:00:00.000Z", "Mostrar catálogo");
        let again = create(1, "2026-12-16T16:00:00.000Z", "Mostrar catálogo");
        let b = create(2, "2026-12-16T16:00:00.000Z", "Mostrar ofertas");
        assert_eq!(a.source_json(), again.source_json());
        assert_eq!(a.html(), again.html());
        assert_ne!(a.html_sha256(), b.html_sha256());
        assert_eq!(b.project_id(), ID);
        assert_eq!(b.revision(), 2);
    }
}
