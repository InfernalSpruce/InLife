import {
  AlignLeft, AudioLines, Bookmark, ChevronRight, Code, Database, DatabaseBackup, File, FilePlus, GitFork, Heading1, Heading2, Heading3,
  Heading4, Image, Lightbulb, Link2, List, ListOrdered, ListTodo,
  PanelsTopLeft, Minus, Paperclip, Quote, Repeat2, Sigma, Smile, Table2, Type, Video, type LucideIcon,
} from 'lucide-react'
import { ServiceLogo } from './EmbeddedMedia'
import { GoogleProductIcon } from './GoogleProductIcon'

const icons: Record<string, LucideIcon> = {
  paragraph: Type, heading: Heading1, heading_2: Heading2, heading_3: Heading3, heading_4: Heading4,
  toggle_heading: Heading1, toggle_heading_2: Heading2, toggle_heading_3: Heading3, toggle_heading_4: Heading4,
  quote: Quote, callout: Lightbulb, divider: Minus,
  bullet_list: List, numbered_list: ListOrdered, check_list: ListTodo, toggle_list: AlignLeft,
  subpage: FilePlus, pageLink: Link2, database: Database, linkedDatabase: DatabaseBackup, table: Table2,
  image: Image, video: Video, audio: AudioLines, file: Paperclip,
  code_block: Code, htmlWidget: PanelsTopLeft, formula: Sigma, mindMap: GitFork, emoji: Smile, bookmark: Bookmark, synced: Repeat2,
}

export function BlockTypeIcon({ name, size = 16 }: { name: string; size?: number }) {
  if (name === 'googleDrive' || name === 'googleCalendar') return <span className="block-type-icon" aria-hidden="true" data-block-icon={name}>
    <GoogleProductIcon app={name === 'googleDrive' ? 'drive' : 'calendar'} size={24}/>
  </span>
  if (name === 'figma' || name === 'spotify' || name === 'onedrive' || name === 'codepen' || name === 'miro') return <span className="block-type-icon" aria-hidden="true" data-block-icon={name}>
    <ServiceLogo service={name} size={24}/>
  </span>
  const Icon = icons[name] ?? File
  return <span className="block-type-icon" aria-hidden="true" data-block-icon={name}>
    {name?.startsWith('toggle_') && <ChevronRight className="block-type-disclosure" size={9} />}
    <Icon size={size} />
  </span>
}

export function blockTypeLabel(name: string, label: string) {
  return name?.startsWith('toggle_') ? label.replace(' ', '\n') : label
}
