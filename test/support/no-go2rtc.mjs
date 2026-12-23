// Imported first by the tests that start server.js. They kill it with SIGKILL, which would leave go2rtc running and
// holding its ports: an Argo in use on the same computer would then lose its cameras. So those tests never start the
// real go2rtc and never talk to the one of a running Argo.
process.env.GO2RTC_BIN = '/nonexistent/go2rtc';
process.env.GO2RTC_API_PORT = '19840';
