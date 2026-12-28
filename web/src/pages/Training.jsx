// Training — the campaign's training, for every role (GET /api/learn):
// courses of modules. A module mixes materials — its own words and file,
// then more in order: documents, video, audio, pictures, links, notes — and
// is the marker of progress: read on its own page, ticked "Done", counted
// per course ("2 of 5 modules done"). The desk edits in place (Edit):
// courses, modules and their materials, files (PDF, Office, pictures,
// audio, short video; big video is a link), who may see each module
// (everyone signed in · the desk · public, which puts it on the site at
// /learn/<slug>), and sees who has done what (Progress).
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { renderMarkdown } from '@base-win/shared/markdown';
import { ApiError, action, apiGet } from '../api.js';
import './training.css';
import '../editor.css';
import { at } from '../base.js';
import { t as wt } from '../training-words.js';
import { BRAND, ex } from '../brand.js'; // BRAND.learn: what this campaign calls its training ("Training" unless its server says otherwise)

const DESK = ['manager', 'staff', 'treasurer'];
// Lists hold keys; their words are read at render, in the member's language.
const KINDS = ['note', 'document', 'video', 'audio', 'picture', 'contacts', 'procedure'].map((key) => ({ key, what: `training.what.${key}` }));
// A module's further materials (learn_parts), in order.
const PART_KINDS = [
  { key: 'video', what: 'training.what.video' },
  { key: 'document', what: 'training.what.document' },
  { key: 'audio', what: 'training.what.audio' },
  { key: 'picture', what: 'training.what.picture' },
  { key: 'link', what: 'training.what.partLink' },
  { key: 'note', what: 'training.what.partNote' },
];
const KIND_KEYS = ['note', 'document', 'video', 'audio', 'picture', 'contacts', 'procedure', 'link'];
const kindLabel = (k) => (KIND_KEYS.includes(k) ? wt(`training.kind.${k}`) : undefined);
// What a module holds, in words: "Note · Video · Document".
const holds = (l) => [...new Set([kindLabel(l.kind), ...(l.parts || []).map((k) => kindLabel(k))].filter(Boolean))].join(' · ');
const AUDIENCES = ['everyone', 'desk', 'public'];
const FILE_MAX = 12 * 1024 * 1024;
const kb = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const ACCEPT = '.pdf,.docx,.pptx,.xlsx,.png,.jpg,.jpeg,.webp,.gif,.mp3,.m4a,.wav,.ogg,.mp4,.webm,application/pdf,image/*,audio/*,video/mp4,video/webm';

const embedOf = (link) => {
  const yt = /^https:\/\/(?:www\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([\w-]{6,20})/i.exec(link || '');
  if (yt) return `https://www.youtube-nocookie.com/embed/${yt[1]}`;
  const vm = /^https:\/\/(?:www\.)?vimeo\.com\/(\d{5,12})/i.exec(link || '');
  if (vm) return `https://player.vimeo.com/video/${vm[1]}`;
  return null;
};
const toDataUrl = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(new Error(wt('training.readFail')));
  r.readAsDataURL(file);
});

const useLearn = () => useQuery({ queryKey: ['learn'], queryFn: () => apiGet('/learn'), staleTime: 30_000 });

export default function Training() {
  const { me } = useOutletContext();
  const { id } = useParams();
  const desk = DESK.includes(me?.role);
  if (id === 'progress') return desk ? <Progress /> : <Home me={me} desk={desk} />;
  if (id) return <Lesson id={id} me={me} desk={desk} />;
  return <Home me={me} desk={desk} />;
}

// ── The home: sections and lessons ──
function Home({ desk }) {
  const q = useLearn();
  const [edit, setEdit] = useState(false);
  const [adding, setAdding] = useState(null); // 'section' | { section_id } for a lesson
  const headId = useId();
  if (q.isError && !q.data) return <p className="error" role="alert">{wt('training.loadFail', { name: BRAND.learn, error: q.error.message })}</p>;
  if (!q.data) return <p className="muted">{wt('training.loading')}</p>;
  const d = q.data;
  const groups = [...d.sections, ...(d.unfiled.length ? [{ id: null, title: d.sections.length ? wt('training.more') : '', lessons: d.unfiled }] : [])];
  const empty = d.total === 0;
  return (
    <div className="lu">
      <div className="page-head lu-head">
        <div>
          <span className="eyebrow">{wt('training.eyebrow')}</span>
          <h1 id={headId}>{BRAND.learn}</h1>
        </div>
        {desk && (
          <div className="head-actions lu-tools">
            <Link className="btn btn-quiet" to="/training/progress">{wt('training.progress')}</Link>
            <button type="button" className={`btn${edit ? ' btn-primary' : ''}`} aria-pressed={edit} onClick={() => { setEdit((v) => !v); setAdding(null); }}>{edit ? wt('training.doneEditing') : wt('training.edit')}</button>
          </div>
        )}
      </div>
      {!empty && (
        <p className="lu-progress" role="status">
          <span className="lu-bar" aria-hidden="true"><span style={{ width: `${d.total ? Math.round((d.done / d.total) * 100) : 0}%` }} /></span>
          {wt('training.youDone', { n: d.total, count: d.total, done: <strong key="done" className="mono">{d.done}</strong> })}{desk && d.members ? <span className="muted"> · {wt('training.members', { count: d.members })}</span> : null}
        </p>
      )}
      {empty && !edit && (
        <div className="pp-empty">
          <p>{desk ? wt('training.empty.desk') : wt('training.empty.volunteer')}</p>
        </div>
      )}
      {groups.map((s) => (
        <section key={s.id || 'more'} className="lu-sec" aria-label={s.title || wt('training.modules')}>
          {(s.title || edit) && (
            <header className="lu-sec__head">
              <h2 className="lu-sec__h">{s.title || wt('training.notInCourse')}{s.note && <span className="muted lu-sec__note"> · {s.note}</span>}</h2>
              {s.lessons.length > 0 && (
                <span className="lu-course" aria-label={wt('training.courseDone', { n: 2, count: s.lessons.length, done: s.lessons.filter((l) => l.done).length })}>
                  <span className="lu-bar lu-bar--sm" aria-hidden="true"><span style={{ width: `${Math.round((s.lessons.filter((l) => l.done).length / s.lessons.length) * 100)}%` }} /></span>
                  <span className="mono muted">{wt('training.courseDone', { n: s.lessons.length, count: s.lessons.length, done: s.lessons.filter((l) => l.done).length })}</span>
                </span>
              )}
              {edit && s.id && <SectionTools section={s} />}
            </header>
          )}
          <ul className="lu-list">
            {s.lessons.map((l) => (
              <li key={l.id}>
                <Link className={`lu-row${l.done ? ' is-done' : ''}${!l.published ? ' is-draft' : ''}`} to={`/training/${l.id}`}>
                  <KindMark kind={l.kind} done={l.done} />
                  <span className="lu-row__main">
                    <span className="lu-row__title">{l.title}{!l.published && <span className="chip lu-chip">{wt('training.chip.draft')}</span>}{l.audience === 'desk' && <span className="chip lu-chip">{wt('training.chip.desk')}</span>}{l.audience === 'public' && <span className="chip lu-chip">{wt('training.chip.public')}</span>}</span>
                    <span className="lu-row__sub">{holds(l)}{l.excerpt ? ` · ${l.excerpt}` : ''}</span>
                  </span>
                  {desk && typeof l.done_by === 'number' && <span className="lu-row__n mono" title={wt('training.doneBy')}>{l.done_by}</span>}
                  <span className="today-chev" aria-hidden="true">›</span>
                </Link>
              </li>
            ))}
            {edit && (
              <li className="lu-addrow">
                {adding && adding.section_id === s.id ? (
                  <LessonForm sectionId={s.id} sections={d.sections} onDone={() => setAdding(null)} />
                ) : (
                  <button type="button" className="btn btn-quiet" onClick={() => setAdding({ section_id: s.id })}>{s.title ? wt('training.addModuleTo', { course: s.title }) : wt('training.addModule')}</button>
                )}
              </li>
            )}
          </ul>
        </section>
      ))}
      {edit && (
        <div className="lu-addsec">
          {adding === 'section'
            ? <SectionForm onDone={() => setAdding(null)} />
            : <button type="button" className="btn" onClick={() => setAdding('section')}>{wt('training.addCourse')}</button>}
          {!d.sections.length && adding !== 'section' && !adding && (
            <button type="button" className="btn btn-quiet" onClick={() => setAdding({ section_id: null })}>{wt('training.addModule')}</button>
          )}
          {adding && adding.section_id === null && !d.unfiled.length && <LessonForm sectionId={null} sections={d.sections} onDone={() => setAdding(null)} />}
          {d.public_url && d.sections.concat([{ lessons: d.unfiled }]).some((s) => s.lessons.some((l) => l.audience === 'public')) && (
            <p className="muted lu-note">{wt('training.publicAt', { link: <a key="link" href={at(d.public_url)} target="_blank" rel="noopener noreferrer">{d.public_url}</a> })}</p>
          )}
        </div>
      )}
    </div>
  );
}

function KindMark({ kind, done }) {
  const short = { note: 'N', document: 'D', video: 'V', audio: 'A', picture: 'P', contacts: 'C', procedure: 'S' }[kind] || '?';
  return <span className={`lu-mark lu-mark--${kind}${done ? ' is-done' : ''}`} aria-hidden="true">{done ? '✓' : short}</span>;
}

function useSaver() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async (name, input) => {
    setBusy(true); setError(null);
    try {
      const r = await action(name, input);
      await queryClient.invalidateQueries({ queryKey: ['learn'] });
      return r;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : wt('training.noSignal'));
      return null;
    } finally { setBusy(false); }
  };
  return { run, busy, error };
}

function SectionForm({ section, onDone }) {
  const [title, setTitle] = useState(section?.title || '');
  const [note, setNote] = useState(section?.note || '');
  const { run, busy, error } = useSaver();
  const id = useId();
  const submit = async (e) => {
    e.preventDefault();
    const r = await run('learn.section.save', { id: section?.id, title, note: note || null });
    if (r) onDone();
  };
  return (
    <form className="lu-form" onSubmit={submit}>
      <label htmlFor={`${id}-t`} className="ws-label">{wt('training.course')}</label>
      <input id={`${id}-t`} className="input" value={title} maxLength={120} required autoFocus placeholder={wt('training.courseExample')} onChange={(e) => setTitle(e.target.value)} />
      <label htmlFor={`${id}-n`} className="ws-label">{wt('training.courseLine')}</label>
      <input id={`${id}-n`} className="input" value={note} maxLength={500} placeholder={wt('training.courseLineExample')} onChange={(e) => setNote(e.target.value)} />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="lu-form__acts">
        <button type="submit" className="btn btn-primary" disabled={busy || !title.trim()}>{section ? wt('training.save') : wt('training.addCourseButton')}</button>
        <button type="button" className="btn btn-quiet" onClick={onDone}>{wt('training.cancel')}</button>
      </div>
    </form>
  );
}

function SectionTools({ section }) {
  const [editing, setEditing] = useState(false);
  const [ask, setAsk] = useState(false);
  const { run, busy } = useSaver();
  if (editing) return <SectionForm section={section} onDone={() => setEditing(false)} />;
  return (
    <span className="lu-sec__tools">
      <button type="button" className="btn btn-quiet" onClick={() => setEditing(true)}>{wt('training.rename')}</button>
      {ask ? (
        <span className="ops-confirm">
          <span>{wt('training.removeCourseAsk')}</span>
          <button type="button" className="btn ops-danger" disabled={busy} onClick={() => run('learn.section.remove', { id: section.id })}>{wt('training.yes')}</button>
          <button type="button" className="btn btn-quiet" onClick={() => setAsk(false)}>{wt('training.no')}</button>
        </span>
      ) : <button type="button" className="btn btn-quiet" onClick={() => setAsk(true)}>{wt('training.remove')}</button>}
    </span>
  );
}

// One more material in a module: what it is, a title, then its file, link or words.
function PartEditor({ part, n, total, onChange, onRemove, onMove }) {
  const id = useId();
  const [uploading, setUploading] = useState(false);
  const [fileError, setFileError] = useState(null);
  const set = (k, v) => onChange({ ...part, [k]: v });
  const wantsFile = ['document', 'audio', 'picture', 'video'].includes(part.kind);
  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > FILE_MAX) { setFileError(wt('training.tooBig')); return; }
    setUploading(true); setFileError(null);
    try {
      const r = await action('learn.asset.upload', { data: await toDataUrl(file), name: file.name.slice(0, 200) });
      onChange({ ...part, asset: r.asset, kind: ['document', 'audio', 'picture', 'video'].includes(r.asset.kind) ? r.asset.kind : part.kind });
    } catch (err) {
      setFileError(err instanceof ApiError ? err.message : wt('training.uploadFail'));
    } finally { setUploading(false); }
  };
  return (
    <li className="lu-part-ed">
      <div className="lu-form__row">
        <div>
          <label htmlFor={`${id}-k`} className="ws-label">{wt('training.material', { number: n })}</label>
          <select id={`${id}-k`} className="input" value={part.kind} onChange={(e) => set('kind', e.target.value)}>
            {PART_KINDS.map((k) => <option key={k.key} value={k.key}>{kindLabel(k.key)}</option>)}
          </select>
        </div>
        <div className="lu-form__grow">
          <label htmlFor={`${id}-t`} className="ws-label">{wt('training.titleOptional')}</label>
          <input id={`${id}-t`} className="input" value={part.title || ''} maxLength={160} onChange={(e) => set('title', e.target.value)} />
        </div>
      </div>
      <p className="muted lu-form__hint">{PART_KINDS.some((k) => k.key === part.kind) ? wt(PART_KINDS.find((k) => k.key === part.kind).what) : null}</p>
      {wantsFile && (
        <div className="lu-file">
          {part.asset && <p className="lu-file__cur"><strong>{part.asset.name}</strong> <span className="muted mono">{kb(part.asset.bytes)}</span> <button type="button" className="btn btn-quiet" onClick={() => set('asset', null)}>{wt('training.removeFile')}</button></p>}
          <input type="file" accept={ACCEPT} className="lu-file__input" id={`${id}-f`} onChange={pick} />
          <label htmlFor={`${id}-f`} className={`btn${uploading ? ' is-busy' : ''}`}>{uploading ? wt('training.uploading') : part.asset ? wt('training.replaceFile') : wt('training.uploadFile')}</label>
          {fileError && <p className="error" role="alert">{fileError}</p>}
        </div>
      )}
      {(part.kind === 'video' || part.kind === 'link' || part.kind === 'audio') && (
        <>
          <label htmlFor={`${id}-l`} className="ws-label">{part.kind === 'video' ? wt('training.orVideoLink') : part.kind === 'link' ? wt('training.link') : wt('training.orLink')}</label>
          <input id={`${id}-l`} className="input" type="url" value={part.link || ''} maxLength={500} placeholder="https://" onChange={(e) => set('link', e.target.value)} />
        </>
      )}
      <label htmlFor={`${id}-b`} className="ws-label">{part.kind === 'note' ? wt('training.words') : wt('training.fewWords')}</label>
      <textarea id={`${id}-b`} className="input" rows={part.kind === 'note' ? 6 : 2} value={part.body || ''} maxLength={30_000} onChange={(e) => set('body', e.target.value)} />
      <div className="lu-part-ed__acts">
        <button type="button" className="btn btn-quiet" disabled={n === 1} onClick={() => onMove(-1)} aria-label={wt('training.moveUp', { number: n })}>↑</button>
        <button type="button" className="btn btn-quiet" disabled={n === total} onClick={() => onMove(1)} aria-label={wt('training.moveDown', { number: n })}>↓</button>
        <button type="button" className="btn btn-quiet" onClick={onRemove}>{wt('training.takeOut')}</button>
      </div>
    </li>
  );
}

// Add or edit a module: its words and file, more materials, who sees it.
function LessonForm({ lesson, sectionId, sections, onDone, onRemoved }) {
  const [f, setF] = useState(() => ({
    title: lesson?.title || '', kind: lesson?.kind || 'note', body: lesson?.body || '', link: lesson?.link || '',
    section_id: lesson?.section_id ?? sectionId ?? '', audience: lesson?.audience || 'everyone', published: lesson?.published ?? true,
    asset: lesson?.asset || null,
  }));
  const [parts, setParts] = useState(() => (lesson?.parts || []).filter((p) => typeof p === 'object').map((p, i) => ({ ...p, key: p.id || `p${i}` })));
  const addPart = (kind) => setParts((xs) => [...xs, { key: `new${Date.now()}`, kind, title: '', body: '', link: '', asset: null }]);
  const movePart = (i, d) => setParts((xs) => { const ys = [...xs]; const [x] = ys.splice(i, 1); ys.splice(i + d, 0, x); return ys; });
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const [preview, setPreview] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [fileError, setFileError] = useState(null);
  const [ask, setAsk] = useState(false);
  const fileRef = useRef(null);
  const { run, busy, error } = useSaver();
  const id = useId();
  const wantsFile = ['document', 'audio', 'picture', 'video'].includes(f.kind);

  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > FILE_MAX) { setFileError(wt('training.tooBig')); return; }
    setUploading(true); setFileError(null);
    try {
      const data = await toDataUrl(file);
      const r = await action('learn.asset.upload', { data, name: file.name.slice(0, 200) });
      set('asset', r.asset);
      if (r.asset.kind !== f.kind && ['document', 'audio', 'picture', 'video'].includes(r.asset.kind)) set('kind', r.asset.kind);
    } catch (err) {
      setFileError(err instanceof ApiError ? err.message : wt('training.uploadFail'));
    } finally { setUploading(false); }
  };
  const submit = async (e) => {
    e.preventDefault();
    const r = await run('learn.lesson.save', {
      id: lesson?.id, section_id: f.section_id || null, title: f.title, kind: f.kind, body: f.body, link: f.link || null,
      asset_id: f.asset?.id || null, audience: f.audience, published: f.published,
      parts: parts.map((p) => ({ kind: p.kind, title: p.title || null, body: p.body || null, link: p.link || null, asset_id: p.asset?.id || null })),
    });
    if (r) onDone(r.lesson);
  };
  return (
    <form className="lu-form lu-form--lesson" onSubmit={submit}>
      <div className="lu-form__row">
        <div className="lu-form__grow">
          <label htmlFor={`${id}-t`} className="ws-label">{wt('training.title')}</label>
          <input id={`${id}-t`} className="input" value={f.title} maxLength={160} required autoFocus placeholder={wt('training.titleExample')} onChange={(e) => set('title', e.target.value)} />
        </div>
        <div>
          <label htmlFor={`${id}-k`} className="ws-label">{wt('training.opensWith')}</label>
          <select id={`${id}-k`} className="input" value={f.kind} onChange={(e) => set('kind', e.target.value)}>
            {KINDS.map((k) => <option key={k.key} value={k.key}>{kindLabel(k.key)}</option>)}
          </select>
        </div>
      </div>
      <p className="muted lu-form__hint">{KINDS.some((k) => k.key === f.kind) ? wt(KINDS.find((k) => k.key === f.kind).what) : null}</p>
      {(wantsFile || f.asset) && (
        <div className="lu-file">
          {f.asset ? (
            <p className="lu-file__cur"><strong>{f.asset.name}</strong> <span className="muted mono">{kb(f.asset.bytes)}</span> <button type="button" className="btn btn-quiet" onClick={() => set('asset', null)}>{wt('training.removeFile')}</button></p>
          ) : null}
          <input ref={fileRef} type="file" accept={ACCEPT} className="lu-file__input" id={`${id}-f`} onChange={pick} />
          <label htmlFor={`${id}-f`} className={`btn${uploading ? ' is-busy' : ''}`}>{uploading ? wt('training.uploading') : f.asset ? wt('training.replaceFile') : wt('training.uploadFile')}</label>
          <span className="muted lu-form__hint"> {wt('training.fileKinds')}</span>
          {fileError && <p className="error" role="alert">{fileError}</p>}
        </div>
      )}
      {(f.kind === 'video' || f.kind === 'audio' || f.link) && (
        <>
          <label htmlFor={`${id}-l`} className="ws-label">{f.kind === 'video' ? wt('training.videoLink') : wt('training.linkOptional')}</label>
          <input id={`${id}-l`} className="input" type="url" value={f.link} maxLength={500} placeholder="https://www.youtube.com/watch?v=…" onChange={(e) => set('link', e.target.value)} />
        </>
      )}
      <div className="ws-md__bar lu-form__bar">
        <label htmlFor={`${id}-b`} className="ws-label">{f.kind === 'procedure' ? wt('training.steps') : f.kind === 'contacts' ? wt('training.whoToCall') : wt('training.words')}</label>
        <button type="button" className="ws-md__tool ws-md__preview" aria-pressed={preview} onClick={() => setPreview((v) => !v)}>{preview ? wt('training.edit') : wt('training.preview')}</button>
      </div>
      {preview
        // eslint-disable-next-line react/no-danger -- the site's own safe renderer
        ? <div className="ws-md__preview-body ws-prose lu-prose" dangerouslySetInnerHTML={{ __html: renderMarkdown(f.body) || `<p class="muted">${wt('training.nothingYet')}</p>` }} />
        : <textarea id={`${id}-b`} className="input lu-form__text" rows={f.kind === 'note' || f.kind === 'procedure' ? 10 : 5} value={f.body} maxLength={30_000}
          placeholder={f.kind === 'procedure' ? wt('training.example.procedure') : f.kind === 'contacts' ? wt('training.example.contacts', { phone: ex('phone', '555-555-0100'), other: ex('phone.2', '555-555-0101') }) : wt('training.example.words')}
          onChange={(e) => set('body', e.target.value)} />}
      <fieldset className="lu-parts-ed">
        <legend className="ws-label">{wt('training.moreMaterials')}</legend>
        {parts.length > 0 && (
          <ol className="lu-parts-ed__list">
            {parts.map((p, i) => (
              <PartEditor key={p.key} part={p} n={i + 1} total={parts.length}
                onChange={(next) => setParts((xs) => xs.map((x, j) => (j === i ? next : x)))}
                onRemove={() => setParts((xs) => xs.filter((_, j) => j !== i))}
                onMove={(d) => movePart(i, d)} />
            ))}
          </ol>
        )}
        <div className="lu-parts-ed__add" role="group" aria-label={wt('training.addMaterial')}>
          {PART_KINDS.map((k) => <button key={k.key} type="button" className="btn btn-quiet" onClick={() => addPart(k.key)}>{wt('training.addKind', { kind: kindLabel(k.key) })}</button>)}
        </div>
      </fieldset>
      <div className="lu-form__row">
        <div>
          <label htmlFor={`${id}-s`} className="ws-label">{wt('training.course')}</label>
          <select id={`${id}-s`} className="input" value={f.section_id} onChange={(e) => set('section_id', e.target.value)}>
            <option value="">{wt('training.notInCourse')}</option>
            {sections.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-a`} className="ws-label">{wt('training.whoSees')}</label>
          <select id={`${id}-a`} className="input" value={f.audience} onChange={(e) => set('audience', e.target.value)}>
            {AUDIENCES.map((a) => <option key={a} value={a}>{wt(`training.audience.${a}`)}</option>)}
          </select>
        </div>
        <label className="lu-check"><input type="checkbox" checked={f.published} onChange={(e) => set('published', e.target.checked)} /> {wt('training.published')}</label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="lu-form__acts">
        <button type="submit" className="btn btn-primary" disabled={busy || uploading || !f.title.trim()}>{lesson ? wt('training.save') : wt('training.addModuleButton')}</button>
        <button type="button" className="btn btn-quiet" onClick={() => onDone(null)}>{wt('training.cancel')}</button>
        {lesson && (ask ? (
          <span className="ops-confirm">
            <span>{wt('training.removeModuleAsk')}</span>
            <button type="button" className="btn ops-danger" disabled={busy} onClick={async () => { if (await run('learn.lesson.remove', { id: lesson.id })) onRemoved?.(); }}>{wt('training.yes')}</button>
            <button type="button" className="btn btn-quiet" onClick={() => setAsk(false)}>{wt('training.no')}</button>
          </span>
        ) : <button type="button" className="btn btn-quiet lu-form__remove" onClick={() => setAsk(true)}>{wt('training.remove')}</button>)}
      </div>
    </form>
  );
}

// ── One lesson ──
function Lesson({ id, desk }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const home = useLearn();
  const q = useQuery({ queryKey: ['learn', 'lesson', id], queryFn: () => apiGet(`/learn/lessons/${id}`) });
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  useEffect(() => { setEditing(false); }, [id]);
  if (q.isError && !q.data) return <div className="lu"><p className="error" role="alert">{q.error.status === 404 ? wt('training.gone') : q.error.message}</p><Link className="btn" to="/training">{BRAND.learn}</Link></div>;
  if (!q.data) return <p className="muted">{wt('training.loading')}</p>;
  const l = q.data.lesson;
  const section = home.data?.sections.find((s) => s.id === l.section_id);
  const toggleDone = async () => {
    setBusy(true); setErr(null);
    try {
      await action('learn.done', { lesson_id: l.id, done: !l.done });
      queryClient.setQueryData(['learn', 'lesson', id], (d) => (d ? { lesson: { ...d.lesson, done: !l.done } } : d));
      queryClient.invalidateQueries({ queryKey: ['learn'] });
    } catch (e) { setErr(e instanceof ApiError ? e.message : wt('training.noSignal')); } finally { setBusy(false); }
  };
  const embed = embedOf(l.link);
  return (
    <div className="lu lu-lesson">
      <p className="lu-back"><Link to="/training">{wt('training.backTo', { name: BRAND.learn })}</Link>{section && <span className="muted"> · {section.title}</span>}</p>
      {editing ? (
        <LessonForm lesson={l} sections={home.data?.sections || []}
          onDone={(saved) => { setEditing(false); if (saved) { queryClient.invalidateQueries({ queryKey: ['learn', 'lesson', id] }); } }}
          onRemoved={() => navigate('/training')} />
      ) : (
        <>
          <div className="page-head lu-head">
            <div>
              <span className="eyebrow">{[wt('training.module'), section?.title, !l.published ? wt('training.chip.draft') : null, l.audience === 'desk' ? wt('training.audience.desk') : l.audience === 'public' ? wt('training.chip.public') : null].filter(Boolean).join(' · ')}</span>
              <h1>{l.title}</h1>
            </div>
            {desk && <div className="head-actions"><button type="button" className="btn btn-quiet" onClick={() => setEditing(true)}>{wt('training.edit')}</button></div>}
          </div>
          <Media lesson={l} embed={embed} />
          {l.body && (
            // eslint-disable-next-line react/no-danger -- the site's own safe renderer: every character is escaped first
            <div className={`ws-prose lu-prose lu-prose--${l.kind}`} dangerouslySetInnerHTML={{ __html: renderMarkdown(l.body) }} />
          )}
          {(l.parts || []).map((p, i) => (
            <section key={p.id || i} className="lu-part" aria-label={p.title || wt('training.partN', { kind: kindLabel(p.kind), number: i + 1 })}>
              <h2 className="lu-part__h"><span className="eyebrow">{kindLabel(p.kind)}</span>{p.title && <span className="lu-part__t">{p.title}</span>}</h2>
              <Media lesson={{ ...p, title: p.title || l.title }} embed={embedOf(p.link)} />
              {p.body && (
                // eslint-disable-next-line react/no-danger -- the site's own safe renderer: every character is escaped first
                <div className="ws-prose lu-prose" dangerouslySetInnerHTML={{ __html: renderMarkdown(p.body) }} />
              )}
            </section>
          ))}
          {!l.body && !l.asset && !l.link && !(l.parts || []).length && <p className="muted">{wt('training.nothingHere')}</p>}
          <div className="lu-done">
            <button type="button" className={`btn ${l.done ? 'btn-quiet' : 'btn-primary'} today-tap`} disabled={busy} onClick={toggleDone} aria-pressed={l.done}>
              {l.done ? wt('training.doneUndo') : wt('training.markDone')}
            </button>
            {err && <span className="error" role="alert">{err}</span>}
            {l.public_url && desk && <a className="muted lu-public" href={at(l.public_url)} target="_blank" rel="noopener noreferrer">{wt('training.publicPage')} ↗</a>}
          </div>
        </>
      )}
    </div>
  );
}

function Media({ lesson: l, embed }) {
  const a = l.asset;
  if (a) {
    if (a.kind === 'picture') return <figure className="lu-media"><img src={at(a.url)} alt={l.title} /></figure>;
    if (a.kind === 'audio') return <div className="lu-media"><audio controls preload="none" src={at(a.url)} /><a className="lu-dl" href={at(`${a.url}?download=1`)}>{wt('training.downloadName', { name: a.name })}</a></div>;
    if (a.kind === 'video') return <div className="lu-media"><video controls preload="metadata" src={at(a.url)} /></div>;
    if (a.content_type === 'application/pdf') {
      return (
        <div className="lu-media lu-media--doc">
          <iframe className="lu-pdf" src={at(a.url)} title={a.name} />
          <p><a className="btn" href={at(a.url)} target="_blank" rel="noopener noreferrer">{wt('training.openPdf')}</a> <a className="lu-dl" href={at(`${a.url}?download=1`)}>{wt('training.download')}</a></p>
        </div>
      );
    }
    return <div className="lu-media lu-media--doc"><a className="btn" href={at(`${a.url}?download=1`)}>{wt('training.downloadName', { name: a.name })}</a> <span className="muted mono">{kb(a.bytes)}</span></div>;
  }
  if (embed) return <div className="lu-media lu-video"><iframe src={embed} title={l.title} allow="encrypted-media; picture-in-picture; fullscreen" allowFullScreen loading="lazy" /></div>;
  if (l.link) return <p className="lu-media"><a className="btn" href={l.link} target="_blank" rel="noopener noreferrer">{wt(`training.open.${l.kind === 'video' ? 'video' : l.kind === 'audio' ? 'audio' : 'link'}`)} ↗</a></p>;
  return null;
}

// ── Progress (the desk): who has done what ──
function Progress() {
  const q = useQuery({ queryKey: ['learn', 'progress'], queryFn: () => apiGet('/learn/progress') });
  const [open, setOpen] = useState(null);
  const byId = useMemo(() => new Map((q.data?.lessons || []).map((l) => [l.id, l])), [q.data]);
  if (q.isError && !q.data) return <p className="error" role="alert">{q.error.message}</p>;
  if (!q.data) return <p className="muted">{wt('training.loading')}</p>;
  const { members, lessons } = q.data;
  return (
    <div className="lu">
      <p className="lu-back"><Link to="/training">{wt('training.backTo', { name: BRAND.learn })}</Link></p>
      <div className="page-head"><div><span className="eyebrow">{BRAND.learn}</span><h1>{wt('training.progress')}</h1></div></div>
      {!lessons.length ? <p className="muted">{wt('training.noModules')}</p> : (
        <ul className="lu-plist">
          {members.map((m) => {
            const pct = m.of ? Math.round((m.done / m.of) * 100) : 0;
            const isOpen = open === m.id;
            return (
              <li key={m.id}>
                <button type="button" className="lu-prow" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : m.id)}>
                  <span className="lu-prow__main">
                    <span className="lu-prow__name">{m.name} <span className="muted">· {m.role}</span></span>
                    <span className="lu-bar lu-bar--sm" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
                  </span>
                  <span className="mono lu-prow__n">{m.done} / {m.of}</span>
                  <span className="today-chev" aria-hidden="true">{isOpen ? '–' : '+'}</span>
                </button>
                {isOpen && (
                  <ul className="lu-pdetail">
                    {lessons.filter((l) => l.published && (m.role !== 'volunteer' || l.audience !== 'desk')).map((l) => (
                      <li key={l.id} className={m.lessons[l.id] ? 'is-done' : ''}>
                        <span aria-hidden="true">{m.lessons[l.id] ? '✓' : '·'}</span> <Link to={`/training/${l.id}`}>{byId.get(l.id)?.title}</Link>
                        {m.lessons[l.id] && <span className="muted mono"> {new Date(m.lessons[l.id]).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
