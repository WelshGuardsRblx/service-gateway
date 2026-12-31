// Every part of the system is listed here. To add a feature, write a page and add one entry.
// full: hidden from people with basic access (the database enforces it too).
// key: also used for favourites. area: sidebar heading. show(app): who sees it. launcher: tile colour. folder: where it sits on the home page.
import { CircleUser, FolderOpen, Globe, GraduationCap, Archive as Box, Award, BookOpen, Bot, Briefcase, Building2, CalendarDays, CalendarRange, ClipboardCheck, ClipboardList, DoorOpen, Gauge, Gavel, Home as HomeIcon, IdCard, Link2, Megaphone, Network, Newspaper, Palmtree, ScrollText, Settings as Cog, ShieldCheck, SquareUser, TrendingUp, UserCheck, UserX, Users, ContactRound } from 'lucide-react';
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
// The folders on the home page, in order. An empty one is not shown.
export const FOLDERS = [
  { key: 'personal', name: 'Armed Forces Personal Portal', about: 'Everything about you and your career', icon: CircleUser, colour: 'navy' },
  { key: 'myadmin', name: 'MyAdmin', about: 'Leave, requests and other paperwork', icon: FolderOpen, colour: 'green' },
  { key: 'learning', name: 'Defence Learning', about: 'Your training and what is coming up', icon: GraduationCap, colour: 'steel' },
  { key: 'modnet', name: 'MODNET', about: 'Publications and who is who', icon: Globe, colour: 'charcoal' },
  { key: 'people', name: 'Personnel Management', about: 'Staff tools for records and accounts', icon: Users, colour: 'navy' },
  { key: 'site', name: 'Site Management', about: 'Structure, content, roles and settings', icon: Cog, colour: 'charcoal' },
];
export const modules = [
  { key: 'home', name: 'Home', path: '/', area: S, icon: HomeIcon, page: Home },
  { key: 'my-record', folder: 'personal', name: 'My Record', path: '/record', area: S, icon: IdCard, page: MyRecord, launcher: 'navy' },
  { key: 'my-career', folder: 'personal', name: 'My Career', path: '/career', area: S, icon: TrendingUp, page: MyCareer, launcher: 'green' },
  { key: 'my-training', folder: 'learning', name: 'My Training', path: '/training', area: S, icon: Award, page: MyTraining, launcher: 'charcoal' },
  { key: 'calendar', folder: 'learning', name: 'Calendar', path: '/calendar', area: S, icon: CalendarDays, page: CalendarPage, launcher: 'navy' },
  { key: 'courses', folder: 'learning', full: true, name: 'Events and courses', path: '/courses', area: S, icon: CalendarRange, page: Courses, launcher: 'green', extra: [{ path: '/courses/:id', page: CoursePage }] },
  { key: 'my-applications', folder: 'myadmin', full: true, name: 'My Applications', path: '/applications', area: S, icon: ClipboardList, page: MyApplications, launcher: 'steel', extra: [{ path: '/applications/:id', page: ApplicationPage }] },
  { key: 'leave', folder: 'myadmin', name: 'Leave and discharge', path: '/leave', area: S, icon: Palmtree, page: MyActions, launcher: 'charcoal' },
  { key: 'vacancies', folder: 'personal', full: true, name: 'Vacancies', path: '/vacancies', area: S, icon: Briefcase, page: Vacancies, launcher: 'navy', extra: [{ path: '/vacancies/:id', page: VacancyPage }] },
  { key: 'notices', folder: 'modnet', full: true, name: 'Notices', path: '/modnet/notices', area: M, icon: Megaphone, page: Notices, launcher: 'green' },
  { key: 'directory', folder: 'modnet', full: true, name: 'Directory', path: '/modnet/directory', area: M, icon: ContactRound, page: Directory, launcher: 'navy' },
  { key: 'chain', folder: 'modnet', name: 'Chain of Command', path: '/modnet/chain', area: M, icon: Network, page: Chain, launcher: 'steel' },
  { key: 'personalities', folder: 'modnet', name: 'Battalion Personalities', path: '/modnet/personalities', area: M, icon: SquareUser, page: Personalities, launcher: 'green' },
  { key: 'publications', folder: 'modnet', name: 'Publications', path: '/modnet/publications', area: M, icon: BookOpen, page: Publications, launcher: 'charcoal', extra: [{ path: '/modnet/publications/:id', page: PublicationPage }] },
  { key: 'links', folder: 'modnet', full: true, name: 'Links', path: '/modnet/links', area: M, icon: Link2, page: Links, launcher: 'navy' },
  { key: 'admin', folder: 'people', name: 'Overview', tile: 'Admin Panel', path: '/admin', area: A, icon: Gauge, page: AdminHome, launcher: 'charcoal', show: any('personnel.view', 'accounts.review', 'applications.review') },
  { key: 'personnel', folder: 'people', name: 'Personnel', path: '/admin/personnel', area: A, icon: Users, page: PersonnelList, launcher: 'navy', show: any('personnel.view'), extra: [{ path: '/admin/personnel/:id', page: PersonnelPage }] },
  { key: 'archive', folder: 'people', name: 'Archive', path: '/admin/archive', area: A, icon: Box, page: ArchiveList, launcher: 'steel', show: any('personnel.view') },
  { key: 'review', folder: 'myadmin', name: 'Applications', tile: 'Review Applications', path: '/admin/applications', area: A, icon: ClipboardCheck, page: ReviewApplications, launcher: 'green', show: any('applications.review') },
  { key: 'leave-admin', folder: 'myadmin', name: 'Leave', tile: 'Approve Leave', path: '/admin/leave', area: A, icon: Palmtree, page: LeaveAdmin, launcher: 'navy', show: any('leave.decide') },
  { key: 'discharges', folder: 'myadmin', name: 'Discharge requests', path: '/admin/discharges', area: A, icon: DoorOpen, page: DischargeAdmin, launcher: 'charcoal', show: any('discharge.support', 'personnel.discharge') },
  { key: 'discipline', folder: 'myadmin', name: 'Discipline', path: '/admin/discipline', area: A, icon: Gavel, page: Discipline, launcher: 'steel', show: any('discipline.manage') },
  { key: 'desertions', folder: 'myadmin', name: 'Desertions', path: '/admin/desertions', area: A, icon: UserX, page: Desertions, launcher: 'green', show: any('personnel.discharge') },
  { key: 'accounts', folder: 'people', name: 'Accounts and access', path: '/admin/accounts', area: A, icon: UserCheck, page: Accounts, launcher: 'steel', show: any('accounts.review', 'roles.assign') },
  { key: 'structure', folder: 'site', name: 'Structure', path: '/admin/structure', area: A, icon: Building2, page: Structure, launcher: 'charcoal', show: all('structure.manage') },
  { key: 'content', folder: 'site', name: 'MODNET content', path: '/admin/content', area: A, icon: Newspaper, page: Content, launcher: 'steel', show: any('content.manage') },
  { key: 'roles', folder: 'site', name: 'Roles', path: '/admin/roles', area: A, icon: ShieldCheck, page: Roles, launcher: 'green', show: (a) => a.sys },
  { key: 'audit', folder: 'site', name: 'Audit log', path: '/admin/audit', area: A, icon: ScrollText, page: Audit, launcher: 'charcoal', show: any('audit.view') },
  { key: 'discord', folder: 'site', name: 'Discord bot', path: '/admin/discord', area: A, icon: Bot, page: Discord, launcher: 'navy', show: (a) => a.sys },
  { key: 'settings', folder: 'site', name: 'Settings', path: '/admin/settings', area: A, icon: Cog, page: Settings, launcher: 'navy', show: (a) => a.sys },
];
export const visible = (app) => modules.filter((m) => !(m.full && app.me.basic) && (!m.show || m.show(app)));
