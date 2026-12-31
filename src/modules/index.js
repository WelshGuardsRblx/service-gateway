// Every part of the system is listed here. To add a feature, write a page and add one entry.
// full: hidden from people with basic access (the database enforces it too).
// key: also used for favourites. area: sidebar heading. show(app): who sees it. launcher: tile colour.
import { Archive as Box, Award, BookOpen, Bot, Briefcase, Building2, CalendarDays, CalendarRange, ClipboardCheck, ClipboardList, DoorOpen, Gauge, Gavel, Home as HomeIcon, IdCard, Link2, Megaphone, Network, Newspaper, Palmtree, ScrollText, Settings as Cog, ShieldCheck, SquareUser, TrendingUp, UserCheck, UserX, Users, ContactRound } from 'lucide-react';
import Home from './Home.jsx';
import { MyCareer, MyRecord, MyTraining } from './Record.jsx';
import { CalendarPage, CoursePage, Courses } from './Courses.jsx';
import { MyApplications, ReviewApplications, ApplicationPage } from './Applications.jsx';
import { Chain, Directory, Links, Notices, PublicationPage, Publications } from './Modnet.jsx';
import { Desertions, DischargeAdmin, Discipline, LeaveAdmin, MyActions, Vacancies, VacancyPage } from './Actions.jsx';
import { Discord } from './Discord.jsx';
import { Personalities } from './Personalities.jsx';
import { Accounts, AdminHome, ArchiveList, PersonnelList, PersonnelPage } from './Admin.jsx';
import { Audit, Content, Roles, Settings, Structure } from './System.jsx';

export const AREAS = ['My service', 'MODNET', 'Administration'];
const S = 'My service', M = 'MODNET', A = 'Administration';
const any = (...ks) => (app) => ks.some((k) => app.can(k)), all = (...ks) => (app) => ks.some((k) => app.canAll(k));
export const modules = [
  { key: 'home', name: 'Home', path: '/', area: S, icon: HomeIcon, page: Home },
  { key: 'my-record', name: 'My Record', path: '/record', area: S, icon: IdCard, page: MyRecord, launcher: 'navy' },
  { key: 'my-career', name: 'My Career', path: '/career', area: S, icon: TrendingUp, page: MyCareer, launcher: 'green' },
  { key: 'my-training', name: 'My Training', path: '/training', area: S, icon: Award, page: MyTraining, launcher: 'charcoal' },
  { key: 'calendar', name: 'Calendar', path: '/calendar', area: S, icon: CalendarDays, page: CalendarPage, launcher: 'navy' },
  { key: 'courses', full: true, name: 'Events and courses', path: '/courses', area: S, icon: CalendarRange, page: Courses, launcher: 'green', extra: [{ path: '/courses/:id', page: CoursePage }] },
  { key: 'my-applications', full: true, name: 'My Applications', path: '/applications', area: S, icon: ClipboardList, page: MyApplications, launcher: 'steel', extra: [{ path: '/applications/:id', page: ApplicationPage }] },
  { key: 'leave', name: 'Leave and discharge', path: '/leave', area: S, icon: Palmtree, page: MyActions, launcher: 'charcoal' },
  { key: 'vacancies', full: true, name: 'Vacancies', path: '/vacancies', area: S, icon: Briefcase, page: Vacancies, launcher: 'navy', extra: [{ path: '/vacancies/:id', page: VacancyPage }] },
  { key: 'notices', full: true, name: 'Notices', path: '/modnet/notices', area: M, icon: Megaphone, page: Notices, launcher: 'green' },
  { key: 'directory', full: true, name: 'Directory', path: '/modnet/directory', area: M, icon: ContactRound, page: Directory, launcher: 'navy' },
  { key: 'chain', name: 'Chain of Command', path: '/modnet/chain', area: M, icon: Network, page: Chain, launcher: 'steel' },
  { key: 'personalities', name: 'Battalion Personalities', path: '/modnet/personalities', area: M, icon: SquareUser, page: Personalities, launcher: 'green' },
  { key: 'publications', name: 'Publications', path: '/modnet/publications', area: M, icon: BookOpen, page: Publications, launcher: 'charcoal', extra: [{ path: '/modnet/publications/:id', page: PublicationPage }] },
  { key: 'links', full: true, name: 'Links', path: '/modnet/links', area: M, icon: Link2, page: Links, launcher: 'navy' },
  { key: 'admin', name: 'Overview', tile: 'Admin Panel', path: '/admin', area: A, icon: Gauge, page: AdminHome, launcher: 'charcoal', show: any('personnel.view', 'accounts.review', 'applications.review') },
  { key: 'personnel', name: 'Personnel', path: '/admin/personnel', area: A, icon: Users, page: PersonnelList, launcher: 'navy', show: any('personnel.view'), extra: [{ path: '/admin/personnel/:id', page: PersonnelPage }] },
  { key: 'archive', name: 'Archive', path: '/admin/archive', area: A, icon: Box, page: ArchiveList, launcher: 'steel', show: any('personnel.view') },
  { key: 'review', name: 'Applications', tile: 'Review Applications', path: '/admin/applications', area: A, icon: ClipboardCheck, page: ReviewApplications, launcher: 'green', show: any('applications.review') },
  { key: 'leave-admin', name: 'Leave', tile: 'Approve Leave', path: '/admin/leave', area: A, icon: Palmtree, page: LeaveAdmin, launcher: 'navy', show: any('leave.decide') },
  { key: 'discharges', name: 'Discharge requests', path: '/admin/discharges', area: A, icon: DoorOpen, page: DischargeAdmin, launcher: 'charcoal', show: any('discharge.support', 'personnel.discharge') },
  { key: 'discipline', name: 'Discipline', path: '/admin/discipline', area: A, icon: Gavel, page: Discipline, launcher: 'steel', show: any('discipline.manage') },
  { key: 'desertions', name: 'Desertions', path: '/admin/desertions', area: A, icon: UserX, page: Desertions, launcher: 'green', show: any('personnel.discharge') },
  { key: 'accounts', name: 'Accounts and access', path: '/admin/accounts', area: A, icon: UserCheck, page: Accounts, launcher: 'steel', show: any('accounts.review', 'roles.assign') },
  { key: 'structure', name: 'Structure', path: '/admin/structure', area: A, icon: Building2, page: Structure, launcher: 'charcoal', show: all('structure.manage') },
  { key: 'content', name: 'MODNET content', path: '/admin/content', area: A, icon: Newspaper, page: Content, launcher: 'steel', show: any('content.manage') },
  { key: 'roles', name: 'Roles', path: '/admin/roles', area: A, icon: ShieldCheck, page: Roles, launcher: 'green', show: (a) => a.sys },
  { key: 'audit', name: 'Audit log', path: '/admin/audit', area: A, icon: ScrollText, page: Audit, launcher: 'charcoal', show: any('audit.view') },
  { key: 'discord', name: 'Discord bot', path: '/admin/discord', area: A, icon: Bot, page: Discord, launcher: 'navy', show: (a) => a.sys },
  { key: 'settings', name: 'Settings', path: '/admin/settings', area: A, icon: Cog, page: Settings, launcher: 'navy', show: (a) => a.sys },
];
export const visible = (app) => modules.filter((m) => !(m.full && app.me.basic) && (!m.show || m.show(app)));
