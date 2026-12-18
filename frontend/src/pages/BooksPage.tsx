import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { Link } from "react-router";
import { BookOpen, ChevronDown, Heart, Plus, Search } from "lucide-react";
import { getBook, getBookCatalogPage, type Book } from "../api/books";
import type { LibraryStatus } from "../api/movies";
import { bookFormatLabels, bookStatusLabels, progressText } from "./bookUi";
import { ErrorState, LoadingState } from "../components/AsyncState";
import { CatalogLoadMore } from "../components/CatalogLoadMore";
import { useToast } from "../components/ToastContext";
import { useLatestRequest } from "../hooks/useLatestRequest";
import { useCatalogPage } from "../hooks/useCatalogPage";
import { getApiErrorMessage } from "../api/client";
import { BookForm } from "../components/BookForm";
import "./BooksPage.css";

export function BooksPage() {
  const requests = useLatestRequest();
  const { showToast } = useToast();
  const [editing, setEditing] = useState<Book | "new" | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<LibraryStatus | "">("");
  const [openingId, setOpeningId] = useState<number | null>(null);
  const [statisticsExpanded, setStatisticsExpanded] = useState(false);
  const pageRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const focusTargetRef = useRef<"new" | number>("new");
  const focusAfterDialogRef = useRef(false);

  const fetchPage = useCallback((offset: number, limit: number) => getBookCatalogPage(offset, limit, query, status), [query, status]);
  const { items: visible, statistics, total, loading, loadingMore, error, moreError, load } = useCatalogPage(fetchPage, "Не удалось загрузить книги");
  useEffect(() => {
    if (!focusAfterDialogRef.current || loading || editing) return;
    focusAfterDialogRef.current = false;
    const target = focusTargetRef.current;
    const fallback = target === "new" ? addRef.current : pageRef.current?.querySelector<HTMLButtonElement>(`[data-book-id="${target}"] .books-catalog-add-library`) ?? addRef.current;
    (triggerRef.current?.isConnected ? triggerRef.current : fallback)?.focus({ preventScroll: true });
  }, [loading, editing]);
  const openForm = (book: number | "new", trigger: HTMLButtonElement) => {
    triggerRef.current = trigger;
    focusTargetRef.current = book;
    if (book === "new") {
      requests.invalidate();
      setOpeningId(null);
      setEditing(book);
      return;
    }
    void requests.run(() => getBook(book), {
      onStart: () => setOpeningId(book),
      onSuccess: setEditing,
      onError: reason => showToast(getApiErrorMessage(reason, "Не удалось открыть книгу"), "error"),
      onFinish: () => setOpeningId(null),
    });
  };
  const finishDialog = (refresh = false) => {
    focusAfterDialogRef.current = true;
    setEditing(null);
    if (refresh) void load();
  };
  const readingMinutes = statistics?.readingMinutes ?? 0;
  const filtered = Boolean(query.trim() || status);

  return <div ref={pageRef} className="books-library-page">
    <section className="books-catalog-toolbar" aria-label="Управление каталогом книг">
      <div className="books-catalog-tabs" role="group" aria-label="Статус книги">{([
        ["", "Все"], ["NOT_STARTED", "Не начато"], ["IN_PROGRESS", "Читаю"], ["PLANNED", "В планах"], ["COMPLETED", "Прочитано"], ["PAUSED", "На паузе"], ["DROPPED", "Брошено"],
      ] as const).map(([value, label]) => <button type="button" key={value || "all"} aria-pressed={status === value} onClick={() => setStatus(value)}>{label}</button>)}</div>
      <div className="books-catalog-search"><Search aria-hidden="true" /><input type="search" aria-label="Найти книгу или автора" value={query} onChange={event => setQuery(event.target.value)} placeholder="Найти книгу или автора" /></div>
      <button ref={addRef} type="button" className="primary-button icon-button books-catalog-add" onClick={event => openForm("new", event.currentTarget)}><Plus aria-hidden="true" />Добавить книгу</button>
    </section>
    <section className="books-catalog-layout">
      <div className="books-catalog-main">
        <div className="books-catalog-heading"><h2>Каталог</h2><output aria-live="polite" aria-atomic="true">{loading ? "Загружаем книги…" : error ? "Книги не загружены" : `Показано: ${visible.length} из ${total}`}</output></div>
        {loading ? <LoadingState message="Загружаем книги…" /> : error ? <ErrorState title="Не удалось загрузить книги" message={error} onRetry={() => void load()} /> : visible.length === 0 ? <div className="books-catalog-empty"><BookOpen aria-hidden="true" /><h2>{filtered ? "Книги не найдены" : "Каталог пока пуст"}</h2><p>{filtered ? "Попробуйте изменить поиск или статус." : "Добавьте первую книгу в каталог."}</p>{filtered && <button type="button" className="secondary-button" onClick={() => { setQuery(""); setStatus(""); }}>Сбросить фильтры</button>}</div> : <section className="books-catalog-grid" aria-label="Книги">{visible.map(book => {
          const inLibrary = book.libraryEntryId != null;
          const progress = Math.max(0, Math.min(100, book.progressPercent));
          return <article className="books-catalog-card" key={book.id} data-book-id={book.id}>
            <Link className="books-catalog-cover" to={`/books/${book.id}`} aria-label={`Открыть книгу «${book.title}»`}>
              <span className="books-catalog-cover-letter" aria-hidden="true">{book.title.slice(0, 1)}</span>
              {book.coverUrl && <img key={book.coverUrl} src={book.coverUrl} alt="" loading="lazy" decoding="async" onError={event => { event.currentTarget.hidden = true; }} />}
              {book.favorite && <span className="books-catalog-favorite" role="img" aria-label="В избранном"><Heart aria-hidden="true" /></span>}
            </Link>
            <div className="books-catalog-copy">
              <h3><Link to={`/books/${book.id}`} title={book.title}>{book.title}</Link></h3>
              <p className="books-catalog-author" title={book.author || undefined}>{book.author || "Автор не указан"}</p>
              <div className="books-catalog-meta"><span>{book.releaseYear ?? "Год не указан"}</span><span>{bookFormatLabels[book.bookFormat]}</span></div>
              <p className="books-catalog-genre" title={book.genre || undefined}>{book.genre || "Жанр не указан"}</p>
              {inLibrary && <div className="books-catalog-progress"><strong>{progressText(book)} <small>· {Math.round(progress)}%</small></strong><div role="progressbar" aria-label={book.bookFormat === "AUDIOBOOK" ? "Прогресс прослушивания" : "Прогресс чтения"} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)} aria-valuetext={progressText(book)}><span style={{ width: `${progress}%` }} /></div></div>}
            </div>
            <div className="books-catalog-personal">{inLibrary ? <>
              <span className={`books-catalog-status ${book.status?.toLowerCase() ?? "not_started"}`}>{bookStatusLabels[book.status ?? "NOT_STARTED"]}</span>
              <strong className="books-catalog-rating" data-rated={book.rating != null} aria-label={book.rating != null ? `Оценка: ${book.rating} из 10` : "Без оценки"}>{book.rating != null ? `${book.rating}/10` : "Без оценки"}</strong>
            </> : <button type="button" className="books-catalog-add-library" disabled={openingId === book.id} aria-label={`Добавить в библиотеку «${book.title}»`} onClick={event => openForm(book.id, event.currentTarget)}><Plus aria-hidden="true" />В библиотеку</button>}</div>
          </article>;
        })}</section>}
        {!loading && !error && <CatalogLoadMore remaining={total - visible.length} loading={loadingMore} error={moreError} onClick={() => void load(true)} />}
      </div>
      <aside className="books-catalog-statistics">
        <p className="eyebrow">Общая статистика</p><h2>Книги <span>{statistics?.total ?? "—"}</span></h2>
        <button type="button" className="books-catalog-statistics-toggle" aria-expanded={statisticsExpanded} aria-controls="books-catalog-statistics-details" onClick={() => setStatisticsExpanded(expanded => !expanded)}>Общая статистика<ChevronDown aria-hidden="true" /></button>
        <div id="books-catalog-statistics-details" className="books-catalog-statistics-details" data-expanded={statisticsExpanded}><dl>{([
          ["Количество книг", statistics?.total], ["В библиотеке", statistics?.inLibrary], ["Не начато", statistics?.notStarted], ["Читаю", statistics?.inProgress], ["В планах", statistics?.planned], ["Прочитано", statistics?.completed], ["На паузе", statistics?.paused], ["Брошено", statistics?.dropped], ["Бумажные", statistics?.paper], ["Электронные", statistics?.ebook], ["Аудиокниги", statistics?.audiobook], ["Сеансы чтения", statistics?.sessionCount], ["Время чтения", statistics && `${Math.floor(readingMinutes / 60)} ч ${readingMinutes % 60} мин`],
        ] as const).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? "—"}</dd></div>)}</dl></div>
      </aside>
    </section>
    {editing && <BookForm returnFocusTo={triggerRef.current} book={editing === "new" ? undefined : editing} onClose={() => finishDialog()} onSaved={() => finishDialog(true)} />}
  </div>;
}
