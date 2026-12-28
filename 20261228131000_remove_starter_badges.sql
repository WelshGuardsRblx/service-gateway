-- Takes off the seven starter badges. Only those exact pictures are removed, so any other badge stays.
delete from public.course_badges where version in (
  'df7be29c8bced575172823f0ddf1eedb',
  '318fb958b0a0193ae3a33b68e7124349',
  '3951191fdd302408579652ae6d19b7d5',
  '46c1d91f107e71289f8c1ec56985b4b7',
  'e508e61c155606fae766dda840f687fd',
  'beb3a3bca25974ce865e4d4881c3f964',
  'de9df31295c4d2801ef10a3015ae89be'
);
