import { useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { apiFetch, LOCAL_MODE } from '../api/client'
import AnswerFields from '../practice/AnswerFields'
import { answerBody, answerError, emptyAnswer, sameAnswer } from '../practice/answers'
import type { Answer, Attempt, PracticeQuestion, Result, SavedAnswer } from '../practice/answers'
import NotFoundPage from './NotFoundPage'

type PracticeAction = 'select' | 'save' | 'next' | 'finish'

async function read<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await apiFetch(path, { signal })
  if (!response.ok) throw new Error(response.status === 403 ? 'Нет доступа к этой попытке.' : response.status === 404 ? 'Попытка не найдена.' : 'Не удалось загрузить попытку. Попробуй ещё раз.')
  return response.json()
}

export default function AttemptPage() {
  const { attemptId } = useParams()
  if (!attemptId || !/^[1-9]\d*$/.test(attemptId)) return <NotFoundPage />
  return <Practice key={attemptId} attemptId={attemptId} />
}

function Practice({ attemptId }: { attemptId: string }) {
  const [params, setParams] = useSearchParams()
  const [attempt, setAttempt] = useState<Attempt | null>(null)
  const [questions, setQuestions] = useState<PracticeQuestion[]>([])
  const [answers, setAnswers] = useState<Record<number, Answer>>({})
  const [saved, setSaved] = useState<Record<number, SavedAnswer>>({})
  const [result, setResult] = useState<Result | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [errorIndex, setErrorIndex] = useState(0)
  const [pending, setPending] = useState<PracticeAction | null>(null)
  const busy = pending !== null
  const [retry, setRetry] = useState(0)
  const lock = useRef(false)
  const requested = Number(params.get('q') ?? '1')
  const index = Number.isInteger(requested) && requested > 0 ? Math.min(requested - 1, Math.max(0, questions.length - 1)) : 0
  const question = questions[index]
  const showAll = LOCAL_MODE && attempt?.mode === 'all'
  const dirty = questions.some(q => answers[q.attempt_question_id] && !sameAnswer(q, answers[q.attempt_question_id], saved[q.attempt_question_id]))
  const savedCount = questions.filter(hasSavedAnswer).length

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      setLoading(true); setError('')
      try {
        const meta = await read<Attempt>(`/attempts/${attemptId}`, controller.signal)
        if (meta.finished_at) {
          const summary = await read<Result>(`/attempts/${attemptId}/result`, controller.signal)
          if (!controller.signal.aborted) { setAttempt(meta); setResult(summary) }
        } else {
          const [rows, stored] = await Promise.all([read<PracticeQuestion[]>(`/attempts/${attemptId}/questions`, controller.signal), read<SavedAnswer[]>(`/attempts/${attemptId}/answers`, controller.signal)])
          if (!rows.length) throw new Error('В попытке нет вопросов.')
          const byId = Object.fromEntries(stored.map(a => [a.attempt_question_id, a]))
          if (!controller.signal.aborted) { setAttempt(meta); setQuestions(rows); setAnswers(byId); setSaved(byId) }
        }
      } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Нет соединения.') }
      finally { if (!controller.signal.aborted) setLoading(false) }
    }
    void load()
    return () => controller.abort()
  }, [attemptId, retry])

  useEffect(() => {
    if (!dirty || attempt?.finished_at) return
    function warn(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, attempt?.finished_at])

  function go(to: number) {
    setParams({ q: String(to + 1) }, { replace: true })
    requestAnimationFrame(() => document.getElementById(`practice-question-${questions[to].attempt_question_id}`)?.focus())
  }

  function checked(q: PracticeQuestion, answer: Answer) {
    const stored = saved[q.attempt_question_id]
    return typeof stored?.is_correct === 'boolean' && sameAnswer(q, answer, stored)
  }

  function hasSavedAnswer(q: PracticeQuestion) {
    const id = q.attempt_question_id
    return LOCAL_MODE ? !!answers[id] && checked(q, answers[id]) : !!saved[id]
  }

  function rememberAnswer(answer: SavedAnswer) {
    const id = answer.attempt_question_id
    setSaved(prev => ({ ...prev, [id]: answer }))
    setAnswers(prev => ({ ...prev, [id]: answer }))
  }

  async function saveQuestion(q: PracticeQuestion, answer: Answer, checking = true) {
    const issue = answerError(q, answer)
    if (issue) throw new Error(issue)
    if (LOCAL_MODE ? checked(q, answer) : sameAnswer(q, answer, saved[q.attempt_question_id])) return
    const body = answerBody(q, answer)
    const response = await apiFetch(`/attempts/${attemptId}/answers`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(checking ? body : { ...body, check: false }) })
    if (!response.ok) {
      if (response.status === 409) {
        const meta = await read<Attempt>(`/attempts/${attemptId}`)
        if (meta.finished_at) { setAttempt(meta); setResult(await read<Result>(`/attempts/${attemptId}/result`)); return }
        if (LOCAL_MODE) {
          const stored = await read<SavedAnswer[]>(`/attempts/${attemptId}/answers`)
          const existing = stored.find(item => item.attempt_question_id === q.attempt_question_id)
          if (existing) {
            rememberAnswer(existing)
            throw new Error('В этой попытке ответ уже зафиксирован.')
          }
        }
      }
      throw new Error(response.status === 422 ? 'Проверь ответ на вопрос.' : 'Ответ не сохранён. Повтори попытку.')
    }
    rememberAnswer(await response.json())
  }

  async function act(action: PracticeAction, target = index, draft?: Answer) {
    const q = questions[target]
    if (lock.current || !q) return
    const answer = draft ?? answers[q.attempt_question_id] ?? emptyAnswer(q)
    lock.current = true; setPending(action); setError(''); setErrorIndex(target)
    try {
      if (action === 'finish') {
        const missing = questions.findIndex(item => {
          const value = answers[item.attempt_question_id] ?? emptyAnswer(item)
          return LOCAL_MODE ? !checked(item, value) : answerError(item, value)
        })
        if (missing !== -1) {
          go(missing)
          setErrorIndex(missing)
          throw new Error(LOCAL_MODE ? 'Перед завершением проверь ответы на все вопросы.' : 'Перед завершением ответь на все вопросы.')
        }
        if (!LOCAL_MODE) for (const item of questions) await saveQuestion(item, answers[item.attempt_question_id])
        const response = await apiFetch(`/attempts/${attemptId}/finish`, { method: 'POST' })
        if (!response.ok && response.status !== 409) throw new Error('Не удалось завершить попытку. Попробуй ещё раз.')
        const meta = await read<Attempt>(`/attempts/${attemptId}`)
        if (!meta.finished_at) throw new Error('Не все ответы сохранены. Проверь вопросы и повтори завершение.')
        setAttempt(meta)
        setResult(await read<Result>(`/attempts/${attemptId}/result`))
      } else {
        await saveQuestion(q, answer, action !== 'select')
        if (action === 'next') go(Math.min(target + 1, questions.length - 1))
      }
    } catch (e) { setError(e instanceof TypeError ? 'Нет соединения. Введённые ответы остались на странице — попробуй сохранить ещё раз.' : e instanceof Error ? e.message : 'Не удалось сохранить ответ.') }
    finally { lock.current = false; setPending(null) }
  }

  function renderQuestion(q: PracticeQuestion, position: number) {
    const id = q.attempt_question_id
    const answer = answers[id] ?? emptyAnswer(q)
    const isChecked = checked(q, answer)
    const feedback = LOCAL_MODE && isChecked ? saved[id].is_correct : null
    const key = LOCAL_MODE && isChecked ? saved[id].key : undefined
    const questionError = errorIndex === position ? error : ''
    const singleChoice = LOCAL_MODE && q.question_type === 'single_choice'
    const singleSelected = singleChoice && answer.selected_option_ids.length > 0
    const showCheckButton = !LOCAL_MODE || !isChecked
    return <section className="practice-card" key={id} aria-labelledby={`practice-question-${id}`}>
      {showAll && <p className="practice-question-number">Вопрос {position + 1}</p>}
      <h2 id={`practice-question-${id}`} tabIndex={-1}>{q.text}</h2>
      <fieldset className="practice-fields" disabled={busy || (LOCAL_MODE && isChecked) || singleSelected}>
        <legend className="sr-only">Ответ на вопрос {position + 1}</legend>
        <AnswerFields question={q} answer={answer} lockSelection={LOCAL_MODE} onChange={value => {
          setAnswers(prev => ({ ...prev, [id]: value }))
          setError('')
          if (singleChoice) void act('select', position, value)
        }} />
      </fieldset>
      <p className={`practice-save-state${feedback === null ? '' : feedback ? ' correct' : ' incorrect'}`} role="status">
        {busy && errorIndex === position ? (LOCAL_MODE && pending !== 'select' ? 'Проверяем…' : 'Сохраняем…')
          : LOCAL_MODE ? (feedback === null ? '' : feedback ? 'Верно' : 'Неверно')
            : sameAnswer(q, answer, saved[id]) ? 'Ответ сохранён' : 'Ответ сохраняется по кнопке ниже'}
      </p>
      {key && <div className="answer-review is-correct">
        <strong>{key.correct_options.length > 1 || key.correct_blanks.length > 1 ? 'Правильные ответы' : 'Правильный ответ'}</strong>
        {key.correct_options.map(option => <p key={option.id}>{option.text}</p>)}
        {key.correct_answer && <p>{key.correct_answer}</p>}
        {key.correct_blanks.map((blank, i) => <p key={i}>{blank.prompt}: {blank.correct_answer}</p>)}
      </div>}
      {questionError && <p className="error" role="alert">{questionError}</p>}
      {(!showAll || showCheckButton) && <div className="practice-controls">
        {!showAll && <button className="secondary-action" disabled={busy || position === 0} onClick={() => { go(position - 1); setError('') }}>Назад</button>}
        {showCheckButton && <button className="secondary-action" disabled={busy} onClick={() => void act('save', position)}>{LOCAL_MODE ? 'Проверить ответ' : 'Сохранить ответ'}</button>}
        {!showAll && position < questions.length - 1 && <button className="primary-action" disabled={busy || (LOCAL_MODE && !isChecked)} onClick={() => void act('next', position)}>{LOCAL_MODE ? 'Следующий вопрос →' : 'Сохранить и дальше →'}</button>}
      </div>}
    </section>
  }

  return <main className="practice-page">
    <Link className="policy-back" to="/" onClick={e => { if (busy || (dirty && !attempt?.finished_at && !window.confirm('Есть несохранённые ответы. Выйти к тестам?'))) e.preventDefault() }}>← Мои тесты</Link>
    {loading ? <p role="status">Загружаем попытку…</p> : result ? <section className="practice-card practice-complete"><span className="success-icon">✓</span><p className="home-kicker">ПОПЫТКА ЗАВЕРШЕНА</p><h1>{result.title}</h1><p className="practice-score">{result.score}%</p><p>Правильных ответов: {result.correct} из {result.total}</p><Link className="primary-action" to={`/attempts/${attemptId}/result`}>Посмотреть ошибки</Link><Link className="secondary-action result-home-link" to="/">К моим тестам</Link></section> : !attempt || !question || attempt.finished_at ? <section className="practice-card"><p role="alert">{error || 'Не удалось загрузить результат.'}</p><button className="secondary-action" onClick={() => setRetry(v => v + 1)}>Повторить</button></section> : <>
      <header className="practice-heading"><p className="home-kicker">ПРОХОЖДЕНИЕ</p><h1>{attempt.test_title}</h1><div className="practice-progress-label"><span>{showAll ? 'Все вопросы' : `Вопрос ${index + 1} из ${questions.length}`}</span><span>{LOCAL_MODE ? 'Проверено' : 'Сохранено'} {savedCount} из {questions.length}</span></div><progress max={questions.length} value={savedCount} aria-label={LOCAL_MODE ? 'Проверенные ответы' : 'Сохранённые ответы'} /></header>
      <nav className="practice-map" aria-label="Вопросы теста">{questions.map((q, i) => {
        const answered = hasSavedAnswer(q)
        const incorrect = LOCAL_MODE && answered && saved[q.attempt_question_id].is_correct === false
        const status = !answered ? '' : LOCAL_MODE ? (incorrect ? ', неверно' : ', верно') : ', сохранён'
        return <button key={q.attempt_question_id} type="button" disabled={busy} aria-current={i === index ? 'step' : undefined} aria-label={`Вопрос ${i + 1}${status}`} className={`${i === index ? 'current' : ''} ${incorrect ? 'incorrect' : answered ? 'answered' : ''}`} onClick={() => { go(i); setError('') }}>{i + 1}</button>
      })}</nav>
      {showAll ? <div className="practice-all">{questions.map(renderQuestion)}</div> : renderQuestion(question, index)}
      <div className="practice-finish"><p>{LOCAL_MODE ? 'После проверки ответ фиксируется.' : 'До завершения можно вернуться к любому вопросу и изменить ответ.'}</p><button className="primary-action" disabled={busy} onClick={() => void act('finish')}>Завершить тест</button></div>
    </>}
  </main>
}
