import { localDateKey, shiftDay } from './calendarDates'
import { DEFAULT_TABLE_VIEW, type Page, type Workspace } from './model'
import type { NoteBlock } from './editorSchema'

export const LOCAL_GUIDE = 'inlife-local-guide'
const demoPage = LOCAL_GUIDE + '-sample'
const demoDb = LOCAL_GUIDE + '-database'
const exampleSync = '95cb20e7-9c2a-4612-8e3d-2719cb587518'

const p = (content: string): NoteBlock => ({ type: 'paragraph', content })
const heading = (content: string, children: NoteBlock[]): NoteBlock => ({
  type: 'heading', props: { level: 2, isToggleable: true }, content, children,
})
const synced = (content: string): NoteBlock => ({ type: 'listvaSynced', props: { syncId: exampleSync }, children: [p(content)] })

const guideVersion = 2
function identify(blocks: NoteBlock[]): NoteBlock[] {
  return blocks.map(block => ({ ...block, id: block.id ?? crypto.randomUUID(),
    children: block.children?.length ? identify(block.children) : block.children } as NoteBlock))
}
const demonstration = (id: string, caption: string): NoteBlock => ({
  type: 'image', props: { url: '/guide-examples/' + id + '.png', name: caption, caption, previewWidth: 720 },
})
const textOf = (content: unknown): string => typeof content === 'string' ? content : Array.isArray(content)
  ? content.map(part => typeof part === 'string' ? part : part?.text ?? '').join('') : ''
const instructions = (content: string): NoteBlock => ({ type: 'listvaCallout', props: { icon: 'lightbulb', backgroundColor: 'blue' }, children: [p(content)] })

export function withLocalGuide(workspace: Workspace): Workspace {
  const previous = workspace.pages.find(page => page.id === LOCAL_GUIDE)
  if (previous?.trashed || previous?.guideVersion === guideVersion) return workspace
  const today = localDateKey()
  const records = [
    { title: 'Собрать материалы', start: today, state: 'В процессе', done: false, hours: 2 },
    { title: 'Проверить черновик', start: shiftDay(today, 1), state: 'Запланировано', done: false, hours: 1.5 },
    { title: 'Согласовать план', start: shiftDay(today, -1), state: 'Готово', done: true, hours: 1 },
  ]
  const blocks: NoteBlock[] = [
    instructions('Раскройте раздел и попробуйте пример. Здесь можно менять блоки, записи и виды базы. Изменения сохраняются в этом браузере.'),
    { type: 'heading', props: { level: 2 }, content: 'Редактор и страницы' },
    heading('Страницы и навигация', [
      p('Создавайте страницы из бокового меню и перетаскивайте их, чтобы менять вложенность. Работайте в нескольких вкладках, открывайте страницы справа и отмечайте звёздочкой то, к чему хотите вернуться.'),
      p('У страницы можно изменить иконку, обложку, шрифт и ширину. Оглавление, перемещение и экспорт находятся в меню страницы. Поиск слева ищет в названиях и содержимом.'),
      { type: 'listvaSubpage', props: { pageId: demoPage, appearance: 'medium' } },
    ]),
    heading('Текст и списки', [
      p('Нажмите / или плюс слева, чтобы добавить блок. Enter создаёт новый блок, Shift+Enter добавляет строку в текущем. Ручка из шести точек открывает настройки и позволяет перетащить блок.'),
      { type: 'heading', props: { level: 3 }, content: 'Пример заголовка' },
      { type: 'bulletListItem', content: 'Маркированный список для идей' },
      { type: 'numberedListItem', content: 'Нумерованный список для шагов' },
      { type: 'checkListItem', props: { checked: false }, content: 'Этот пункт можно отметить' },
      { type: 'toggleListItem', content: 'Раскрываемый список', children: [p('Внутрь можно вложить другие блоки.')] },
      { type: 'listvaEmoji', props: { emoji: '🦊' } },
      { type: 'quote', content: 'Цитата оформляется отдельным блоком.' },
      { type: 'divider' },
      { type: 'listvaCallout', props: { icon: '💡', backgroundColor: 'blue' }, children: [p('В акцентном блоке можно менять цвет фона и иконку.')] },
      p('Протяните выделение по нескольким блокам, чтобы скопировать их или преобразовать через меню ручки.'),
    ]),
    heading('Файлы, ссылки и макет', [
      p('Файлы, изображения, аудио и видео добавляются с устройства или по ссылке. В меню ручки можно поменять источник и задать ширину изображения или видео.'),
      { type: 'image', props: { url: '/inlife-mark.svg', name: 'Эмблема InLife', caption: 'Пример изображения', previewWidth: 96 } },
      { type: 'listvaBookmark', props: { url: 'https://www.openstreetmap.org/', title: 'OpenStreetMap', description: 'Пример широкой веб-закладки.', style: 'wide' } },
      p('У закладки есть два оформления: широкая строка и карточка. Для внутренних ссылок доступны строка, карточки и вставка в текст через @.'),
      { type: 'listvaColumns', children: [
        { type: 'listvaColumn', children: [p('Левая колонка')] },
        { type: 'listvaColumn', children: [p('Правая колонка')] },
      ] },
    ]),
    heading('Синхро-блоки, код и карты', [
      instructions('Попробуйте синхронизацию: щёлкните по тексту в первой рамке и допишите слово. Оно появится во второй рамке на этой же странице.'),
      synced('Этот текст синхронизируется между копиями в пространстве.'),
      synced('Этот текст синхронизируется между копиями в пространстве.'),
      p('У блока кода есть список языков в верхней части. В примере выбран JavaScript.'),
      { type: 'codeBlock', props: { language: 'javascript' }, content: 'const note = "Моя первая заметка";\nconsole.log(note);' },
      { type: 'listvaFormula', content: 'a^2 + b^2 = c^2' },
      { type: 'listvaMindMap', content: 'План', props: { height: 220 }, children: [
        { type: 'paragraph', content: 'Идеи' }, { type: 'paragraph', content: 'Действия' },
      ] },
      demonstration('sync', 'Две копии синхро-блока, JavaScript с подсветкой, формула и интеллект-карта.'),
    ]),
    { type: 'heading', props: { level: 2 }, content: 'Данные и перенос' },
    heading('Базы данных', [
      p('Попробуйте переключить виды в базе ниже. Запись можно открыть как страницу. Значения полей обновляются во всех видах этой базы.'),
      { type: 'listvaDatabase', props: { databaseId: demoDb } },
      demonstration('board', 'Доска с тремя записями, сгруппированными по этапам.'),
      p('В настройках вида задаются порядок и видимость полей, фильтры, сортировки и группировка. В таблице можно настроить итоги, в календаре — переключиться между неделей и месяцем.'),
      p('Доступные виды: таблица, доска, список, галерея, календарь, таймлайн, диаграмма, дашборд, лента, карта и форма. Для повторяющихся записей можно сохранить шаблон.'),
    ]),
    heading('Доступ, экспорт и резервные копии', [
      p('После входа можно включить доступ по ссылке для конкретной страницы и выбрать, включать ли подстраницы. Изменения посетителя по такой ссылке остаются в его сеансе.'),
      p('Для экспорта страницы откройте её меню. Чтобы экспортировать один или несколько блоков, выделите их и выберите «Экспорт» в меню ручки. Доступны PDF, Word, PNG и Markdown.'),
      p('CSV скачивается из меню вида базы. Markdown и CSV с вложениями можно импортировать через настройки InLife. Для полного архива используйте «Резервная копия».'),
    ]),
    heading('Облако и внешние сервисы', [
      p('После входа облачное пространство синхронизируется между устройствами. Чтобы перенести заметки из этого браузера в свой аккаунт, откройте «Пространства» и выберите «Скопировать заметки с устройства».'),
      p('В редактор встраиваются Google Диск, Google Календарь, Figma, Spotify, документы OneDrive, CodePen и Miro. Ссылки на YouTube, RUTUBE и Vimeo работают в блоке «Видео». Доступ и воспроизведение зависят от настроек источника.'),
    ]),
  ]
  const guide: Page = { id: LOCAL_GUIDE, parentId: null, title: 'Возможности InLife', icon: 'book',
    databaseIds: [demoDb], blocks: identify(blocks), guideVersion }
  if (previous) {
    const matched = new Set<NoteBlock>()
    const migrated = guide.blocks.map(block => {
      if (block.type !== 'heading' || !block.props?.isToggleable) return block
      const old = previous.blocks.find(item => item.type === 'heading' && textOf(item.content) === block.content)
      if (!old) return block
      matched.add(old)
      const examples = block.children?.filter(child => child.type === 'image' && child.props?.url?.startsWith('/guide-examples/')) ?? []
      const instructions = block.children?.find(child => child.type === 'listvaCallout')
      const previousContents = old.children?.filter(child => !textOf(child.content).startsWith('Ниже две копии синхро-блока.')) ?? []
      return { ...old, children: [...instructions && block.content === 'Синхро-блоки, код и карты' ? [instructions] : [],
        ...previousContents, ...examples] } as NoteBlock
    })
    const extra = previous.blocks.filter(block => !matched.has(block) &&
      !textOf(block.content).startsWith('Здесь можно попробовать редактор и базы на примерах.'))
    return { ...workspace, pages: workspace.pages.map(page => page === previous
      ? { ...page, blocks: identify([...migrated, ...extra]), guideVersion } : page) }
  }
  return {
    ...workspace,
    pages: [
      guide, ...workspace.pages,
      { id: demoPage, parentId: LOCAL_GUIDE, title: 'Пример вложенной страницы', icon: 'file', databaseIds: [],
        blocks: [p('Эта страница вложена в справку. Можно открыть её через ссылку или боковое меню.')] },
      ...records.map(({ title }, index): Page => ({ id: demoDb + '-page-' + index, parentId: null,
        title, icon: 'file', databaseIds: [], blocks: [p('Здесь можно добавить описание к записи базы.')] })),
    ],
    databases: [...workspace.databases, {
      id: demoDb, name: 'План работы',
      fields: [
        { id: 'phase', name: 'Этап', kind: 'multi-select', options: ['Запланировано', 'В процессе', 'Готово'],
          optionColors: { 'Запланировано': 'gray', 'В процессе': 'blue', 'Готово': 'green' } },
        { id: 'start', name: 'Дата', kind: 'date' }, { id: 'hours', name: 'Часы', kind: 'number' },
        { id: 'done', name: 'Готово', kind: 'checkbox' },
      ],
      rows: records.map(({ start, state, done, hours }, index) => ({ id: demoDb + '-row-' + index,
        pageId: demoDb + '-page-' + index, cells: { start, phase: [state], done, hours } })),
      views: [
        { ...DEFAULT_TABLE_VIEW, columnCalculations: { hours: 'sum' } },
        { id: 'board', name: 'Доска', layout: 'board', boardGroup: { fieldId: 'phase' } },
        { id: 'calendar', name: 'Календарь', layout: 'calendar', displayFieldId: 'start', calendarSpan: 'week' },
      ],
    }],
  }
}
