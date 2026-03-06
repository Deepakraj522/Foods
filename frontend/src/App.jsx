import { useState, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import axios from 'axios';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  LineElement,
  PointElement,
  ArcElement,
  Title,
  Tooltip,
  Legend
} from 'chart.js';
import { Bar, Line, Doughnut } from 'react-chartjs-2';
import './App.css';

ChartJS.register(CategoryScale, LinearScale, BarElement, LineElement, PointElement, ArcElement, Title, Tooltip, Legend);

const API = 'http://localhost:5000/api';

function Login() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await axios.post(`${API}/auth/login`, { username, password });
      localStorage.setItem('token', res.data.token);
      navigate('/dashboard');
    } catch (err) {
      setError('Invalid credentials');
    }
    setLoading(false);
  };

  return (
    <div className="login-page">
      <div className="login-box">
        <h1>FOOD WASTE MONITORING SYSTEM</h1>
        <h2>College Management Portal</h2>
        {error && <p className="error">{error}</p>}
        <form onSubmit={handleLogin}>
          <input type="text" placeholder="Username" value={username} onChange={(e) => setUsername(e.target.value)} required />
          <input type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          <button type="submit" disabled={loading}>{loading ? 'Logging in...' : 'LOGIN'}</button>
        </form>
        <p className="hint">Default: admin / admin123</p>
      </div>
    </div>
  );
}

function Dashboard() {
  const [summary, setSummary] = useState(null);
  const [students, setStudents] = useState([]);
  const [wasteLogs, setWasteLogs] = useState([]);
  const [fines, setFines] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('students');
  const [activeSection, setActiveSection] = useState('summary'); // 'summary' or 'analytics'
  const [analytics, setAnalytics] = useState({
    dailyTrend: [],
    departmentWaste: [],
    topWasters: [],
    wasteDistribution: { normal: 0, exceeded: 0 },
    deviceComparison: [],
    monthlyFines: []
  });
  const [allDepartments, setAllDepartments] = useState([]);
  const navigate = useNavigate();
  const token = localStorage.getItem('token');

  // Sorting state
  const [sortConfig, setSortConfig] = useState({ key: null, direction: 'asc' });

  // Filter state
  const [filters, setFilters] = useState({
    students: { search: '', department: '' },
    wasteLogs: { search: '', status: '', department: '' },
    fines: { search: '', department: '' }
  });

  // Pagination state
  const [entriesPerPage, setEntriesPerPage] = useState(10);
  const [currentPage, setCurrentPage] = useState({ students: 1, wasteLogs: 1, fines: 1 });

  useEffect(() => {
    const fetchData = async () => {
      try {
        const headers = { Authorization: `Bearer ${token}` };
        const [sumRes, wasteRes, fineRes, studentRes] = await Promise.all([
          axios.get(`${API}/dashboard/summary`, { headers }),
          axios.get(`${API}/waste/logs`, { headers }),
          axios.get(`${API}/fines`, { headers }),
          axios.get(`${API}/students`, { headers })
        ]);
        setSummary(sumRes.data.data);
        setWasteLogs(wasteRes.data.data || []);
        setFines(fineRes.data.data || []);
        setStudents(studentRes.data.data || []);

        // Try to fetch departments (optional)
        try {
          const deptRes = await axios.get(`${API}/departments`, { headers });
          setAllDepartments(deptRes.data.data || []);
        } catch (e) {
          console.log('Departments endpoint not available');
        }
      } catch (err) {
        console.error('Fetch error:', err);
        if (err.response?.status === 401) { localStorage.removeItem('token'); navigate('/login'); }
      }
      setLoading(false);
    };
    fetchData();
  }, [token]);

  // Fetch analytics data when analytics section is opened
  useEffect(() => {
    if (activeSection === 'analytics') {
      const fetchAnalytics = async () => {
        try {
          const headers = { Authorization: `Bearer ${token}` };
          const [daily, dept, top, dist, device, monthly] = await Promise.all([
            axios.get(`${API}/analytics/daily-trend`, { headers }),
            axios.get(`${API}/analytics/department-waste`, { headers }),
            axios.get(`${API}/analytics/top-wasters`, { headers }),
            axios.get(`${API}/analytics/waste-distribution`, { headers }),
            axios.get(`${API}/analytics/device-comparison`, { headers }),
            axios.get(`${API}/analytics/monthly-fines`, { headers })
          ]);
          setAnalytics({
            dailyTrend: daily.data.data || [],
            departmentWaste: dept.data.data || [],
            topWasters: top.data.data || [],
            wasteDistribution: dist.data.data || { normal: 0, exceeded: 0 },
            deviceComparison: device.data.data || [],
            monthlyFines: monthly.data.data || []
          });
        } catch (err) {
          console.error('Analytics fetch error:', err);
        }
      };
      fetchAnalytics();
    }
  }, [activeSection, token]);

  const logout = () => { localStorage.removeItem('token'); navigate('/login'); };
  const formatDate = (d) => d ? new Date(d).toLocaleString('en-IN') : '-';

  // Export function
  const handleExport = async (format) => {
    const endpoints = {
      students: 'students',
      wastelogs: 'wastelogs',
      fines: 'fines'
    };
    const endpoint = endpoints[activeTab];
    try {
      const response = await fetch(`${API}/export/${endpoint}?format=${format}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${endpoint}_report.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Export failed:', err);
    }
  };

  // Sort function
  const handleSort = (key) => {
    setSortConfig(prev => ({
      key,
      direction: prev.key === key && prev.direction === 'asc' ? 'desc' : 'asc'
    }));
  };

  const sortData = (data) => {
    if (!sortConfig.key) return data;
    return [...data].sort((a, b) => {
      let aVal = a[sortConfig.key];
      let bVal = b[sortConfig.key];
      if (aVal == null) return 1;
      if (bVal == null) return -1;
      if (typeof aVal === 'string') aVal = aVal.toLowerCase();
      if (typeof bVal === 'string') bVal = bVal.toLowerCase();
      if (aVal < bVal) return sortConfig.direction === 'asc' ? -1 : 1;
      if (aVal > bVal) return sortConfig.direction === 'asc' ? 1 : -1;
      return 0;
    });
  };

  // Filter functions
  const filterStudents = () => {
    let data = students;
    const { search, department } = filters.students;
    if (search) {
      data = data.filter(s =>
        s.name.toLowerCase().includes(search.toLowerCase()) ||
        s.roll_no.toLowerCase().includes(search.toLowerCase()) ||
        s.rfid_uid.toLowerCase().includes(search.toLowerCase())
      );
    }
    if (department) data = data.filter(s => s.department === department);
    return sortData(data);
  };

  const filterWasteLogs = () => {
    let data = wasteLogs;
    const { search, status, department } = filters.wasteLogs;
    if (search) {
      data = data.filter(w =>
        w.student_name.toLowerCase().includes(search.toLowerCase()) ||
        w.roll_no.toLowerCase().includes(search.toLowerCase())
      );
    }
    if (department) data = data.filter(w => w.department === department);
    if (status === 'exceeded') data = data.filter(w => w.waste_weight > 100);
    if (status === 'normal') data = data.filter(w => w.waste_weight <= 100);
    return sortData(data);
  };

  const filterFines = () => {
    let data = fines;
    const { search, department } = filters.fines;
    if (search) {
      data = data.filter(f =>
        f.student_name.toLowerCase().includes(search.toLowerCase()) ||
        f.roll_no.toLowerCase().includes(search.toLowerCase())
      );
    }
    if (department) data = data.filter(f => f.department === department);
    return sortData(data);
  };

  // Get unique departments - use allDepartments if available, fallback to student data
  const departments = allDepartments.length > 0
    ? allDepartments.map(d => d.code)
    : [...new Set(students.map(s => s.department))];

  // Sort icon
  const SortIcon = ({ column }) => (
    <span className="sort-icon">
      {sortConfig.key === column ? (sortConfig.direction === 'asc' ? ' ▲' : ' ▼') : ' ⇅'}
    </span>
  );

  // Pagination helper
  const paginate = (data, tab) => {
    const page = currentPage[tab];
    const start = (page - 1) * entriesPerPage;
    return data.slice(start, start + entriesPerPage);
  };

  const getTotalPages = (totalItems) => Math.ceil(totalItems / entriesPerPage);

  const handlePageChange = (tab, page) => {
    setCurrentPage(prev => ({ ...prev, [tab]: page }));
  };

  // Reset page when filters change
  const updateFilter = (tab, key, value) => {
    setFilters(f => ({ ...f, [tab]: { ...f[tab], [key]: value } }));
    setCurrentPage(prev => ({ ...prev, [tab]: 1 }));
  };

  if (loading) return <div className="loading">Loading...</div>;

  return (
    <div className="portal">
      <header className="header">
        <div className="header-left">
          <h1>FOOD WASTE MONITORING SYSTEM</h1>
          <p>College Mess Management - Administrative Portal</p>
        </div>
        <div className="header-right">
          <span>User: ADMIN</span>
          <button onClick={logout}>Logout</button>
        </div>
      </header>

      <main className="main">
        <section className="summary-section">
          <div className="section-header">
            <h2 className="section-title">System Summary Report</h2>
            <div className="section-controls">
              <button className="export-report-btn" onClick={async () => {
                try {
                  const response = await fetch(`${API}/export/full-report`, {
                    headers: { Authorization: `Bearer ${token}` }
                  });
                  const blob = await response.blob();
                  const url = window.URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = 'Food_Waste_Full_Report.pdf';
                  document.body.appendChild(a);
                  a.click();
                  a.remove();
                  window.URL.revokeObjectURL(url);
                } catch (err) {
                  console.error('Export failed:', err);
                }
              }}>
                Export Full Report (PDF)
              </button>
              <div className="section-toggle">
                <button className={activeSection === 'summary' ? 'active' : ''} onClick={() => setActiveSection('summary')}>Summary</button>
                <button className={activeSection === 'analytics' ? 'active' : ''} onClick={() => setActiveSection('analytics')}>Analytics</button>
              </div>
            </div>
          </div>

          {activeSection === 'summary' && <>
          <div className="summary-cards">
            <div className="stat-card blue">
              <div className="stat-value">{students.length}</div>
              <div className="stat-label">REGISTERED STUDENTS</div>
            </div>
            <div className="stat-card green">
              <div className="stat-value">{summary?.total_waste_events || 0}</div>
              <div className="stat-label">WASTE EVENTS</div>
            </div>
            <div className="stat-card yellow">
              <div className="stat-value">{summary?.total_waste_weight_kg || 0} Kg</div>
              <div className="stat-label">TOTAL WASTE</div>
            </div>
            <div className="stat-card red">
              <div className="stat-value">Rs. {summary?.total_fine_amount || 0}</div>
              <div className="stat-label">FINES COLLECTED</div>
            </div>
            <div className="stat-card purple">
              <div className="stat-value">{summary?.total_fines || 0}</div>
              <div className="stat-label">FINES ISSUED</div>
            </div>
            <div className="stat-card cyan">
              <div className="stat-value">{summary?.today_events || 0}</div>
              <div className="stat-label">TODAY'S EVENTS</div>
            </div>
          </div>

          <div className="tabs">
            <button className={activeTab === 'students' ? 'active' : ''} onClick={() => { setActiveTab('students'); setSortConfig({ key: null, direction: 'asc' }); }}>
              Students ({students.length})
            </button>
            <button className={activeTab === 'wastelogs' ? 'active' : ''} onClick={() => { setActiveTab('wastelogs'); setSortConfig({ key: null, direction: 'asc' }); }}>
              Waste Logs ({wasteLogs.length})
            </button>
            <button className={activeTab === 'fines' ? 'active' : ''} onClick={() => { setActiveTab('fines'); setSortConfig({ key: null, direction: 'asc' }); }}>
              Fines ({fines.length})
            </button>
          </div>

          {/* Filter Controls */}
          {activeTab !== 'analytics' && <div className="filter-bar">
            <label className="entries-label">
              Show
              <select value={entriesPerPage} onChange={(e) => { setEntriesPerPage(Number(e.target.value)); setCurrentPage({ students: 1, wasteLogs: 1, fines: 1 }); }}>
                <option value={10}>10</option>
                <option value={15}>15</option>
                <option value={20}>20</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
              entries
            </label>
            <div className="export-dropdown">
              <select className="export-select" onChange={(e) => { if(e.target.value) { handleExport(e.target.value); e.target.value = ''; } }}>
                <option value="">Export</option>
                <option value="csv">Export as CSV</option>
                <option value="pdf">Export as PDF</option>
              </select>
            </div>
            {activeTab === 'students' && (
              <>
                <input
                  type="text"
                  placeholder="Search name, roll no, RFID..."
                  value={filters.students.search}
                  onChange={(e) => updateFilter('students', 'search', e.target.value)}
                />
                <select
                  value={filters.students.department}
                  onChange={(e) => updateFilter('students', 'department', e.target.value)}
                >
                  <option value="">All Departments</option>
                  {departments.map(d => <option key={d} value={d}>{d}</option>)}
                </select>
                <button className="clear-btn" onClick={() => { setFilters(f => ({ ...f, students: { search: '', department: '' } })); setCurrentPage(p => ({ ...p, students: 1 })); }}>Clear</button>
              </>
            )}
            {activeTab === 'wastelogs' && (
              <>
                <input
                  type="text"
                  placeholder="Search name, roll no..."
                  value={filters.wasteLogs.search}
                  onChange={(e) => updateFilter('wasteLogs', 'search', e.target.value)}
                />
                <select
                  value={filters.wasteLogs.department}
                  onChange={(e) => updateFilter('wasteLogs', 'department', e.target.value)}
                >
                  <option value="">All Departments</option>
                  {departments.map(d => <option key={d} value={d}>{d}</option>)}
                </select>
                <select
                  value={filters.wasteLogs.status}
                  onChange={(e) => updateFilter('wasteLogs', 'status', e.target.value)}
                >
                  <option value="">All Status</option>
                  <option value="normal">Normal</option>
                  <option value="exceeded">Exceeded</option>
                </select>
                <button className="clear-btn" onClick={() => { setFilters(f => ({ ...f, wasteLogs: { search: '', status: '', department: '' } })); setCurrentPage(p => ({ ...p, wasteLogs: 1 })); }}>Clear</button>
              </>
            )}
            {activeTab === 'fines' && (
              <>
                <input
                  type="text"
                  placeholder="Search name, roll no..."
                  value={filters.fines.search}
                  onChange={(e) => updateFilter('fines', 'search', e.target.value)}
                />
                <select
                  value={filters.fines.department}
                  onChange={(e) => updateFilter('fines', 'department', e.target.value)}
                >
                  <option value="">All Departments</option>
                  {departments.map(d => <option key={d} value={d}>{d}</option>)}
                </select>
                <button className="clear-btn" onClick={() => { setFilters(f => ({ ...f, fines: { search: '', department: '' } })); setCurrentPage(p => ({ ...p, fines: 1 })); }}>Clear</button>
              </>
            )}
          </div>}

          <div className="table-container">
            {activeTab === 'students' && (
              <table>
                <thead>
                  <tr>
                    <th>S.No</th>
                    <th className="sortable" onClick={() => handleSort('id')}>ID<SortIcon column="id" /></th>
                    <th className="sortable" onClick={() => handleSort('roll_no')}>Roll Number<SortIcon column="roll_no" /></th>
                    <th className="sortable" onClick={() => handleSort('name')}>Name<SortIcon column="name" /></th>
                    <th className="sortable" onClick={() => handleSort('year')}>Year<SortIcon column="year" /></th>
                    <th className="sortable" onClick={() => handleSort('department')}>Department<SortIcon column="department" /></th>
                    <th>RFID UID</th>
                    <th className="sortable" onClick={() => handleSort('created_at')}>Registered On<SortIcon column="created_at" /></th>
                  </tr>
                </thead>
                <tbody>
                  {filterStudents().length === 0 ? (
                    <tr><td colSpan="8" className="no-data">No records found</td></tr>
                  ) : paginate(filterStudents(), 'students').map((s, i) => (
                    <tr key={s.id}>
                      <td>{(currentPage.students - 1) * entriesPerPage + i + 1}</td>
                      <td>{s.id}</td>
                      <td>{s.roll_no}</td>
                      <td className="left">{s.name}</td>
                      <td>{s.year}</td>
                      <td>{s.department}</td>
                      <td className="mono">{s.rfid_uid}</td>
                      <td>{formatDate(s.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {activeTab === 'wastelogs' && (
              <table>
                <thead>
                  <tr>
                    <th>S.No</th>
                    <th className="sortable" onClick={() => handleSort('id')}>Log ID<SortIcon column="id" /></th>
                    <th className="sortable" onClick={() => handleSort('student_name')}>Student<SortIcon column="student_name" /></th>
                    <th className="sortable" onClick={() => handleSort('roll_no')}>Roll No<SortIcon column="roll_no" /></th>
                    <th className="sortable" onClick={() => handleSort('department')}>Department<SortIcon column="department" /></th>
                    <th>Device</th>
                    <th className="sortable" onClick={() => handleSort('waste_weight')}>Weight (g)<SortIcon column="waste_weight" /></th>
                    <th>Status</th>
                    <th className="sortable" onClick={() => handleSort('created_at')}>Timestamp<SortIcon column="created_at" /></th>
                  </tr>
                </thead>
                <tbody>
                  {filterWasteLogs().length === 0 ? (
                    <tr><td colSpan="9" className="no-data">No records found</td></tr>
                  ) : paginate(filterWasteLogs(), 'wasteLogs').map((w, i) => (
                    <tr key={w.id} className={w.waste_weight > 100 ? 'row-red' : ''}>
                      <td>{(currentPage.wasteLogs - 1) * entriesPerPage + i + 1}</td>
                      <td>{w.id}</td>
                      <td className="left">{w.student_name}</td>
                      <td>{w.roll_no}</td>
                      <td>{w.department}</td>
                      <td>{w.device_id}</td>
                      <td className={w.waste_weight > 100 ? 'text-red' : 'text-green'}>{w.waste_weight}</td>
                      <td>{w.waste_weight > 100 ? <span className="badge red">EXCEEDED</span> : <span className="badge green">NORMAL</span>}</td>
                      <td>{formatDate(w.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {activeTab === 'fines' && (
              <table>
                <thead>
                  <tr>
                    <th>S.No</th>
                    <th className="sortable" onClick={() => handleSort('id')}>Fine ID<SortIcon column="id" /></th>
                    <th className="sortable" onClick={() => handleSort('waste_log_id')}>Log ID<SortIcon column="waste_log_id" /></th>
                    <th className="sortable" onClick={() => handleSort('student_name')}>Student<SortIcon column="student_name" /></th>
                    <th className="sortable" onClick={() => handleSort('roll_no')}>Roll No<SortIcon column="roll_no" /></th>
                    <th className="sortable" onClick={() => handleSort('department')}>Department<SortIcon column="department" /></th>
                    <th className="sortable" onClick={() => handleSort('waste_weight')}>Waste (g)<SortIcon column="waste_weight" /></th>
                    <th className="sortable" onClick={() => handleSort('fine_amount')}>Fine Amount<SortIcon column="fine_amount" /></th>
                    <th className="sortable" onClick={() => handleSort('created_at')}>Issued On<SortIcon column="created_at" /></th>
                  </tr>
                </thead>
                <tbody>
                  {filterFines().length === 0 ? (
                    <tr><td colSpan="9" className="no-data">No records found</td></tr>
                  ) : paginate(filterFines(), 'fines').map((f, i) => (
                    <tr key={f.id}>
                      <td>{(currentPage.fines - 1) * entriesPerPage + i + 1}</td>
                      <td>{f.id}</td>
                      <td>{f.waste_log_id}</td>
                      <td className="left">{f.student_name}</td>
                      <td>{f.roll_no}</td>
                      <td>{f.department}</td>
                      <td>{f.waste_weight}</td>
                      <td className="text-red bold">Rs. {f.fine_amount}</td>
                      <td>{formatDate(f.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            </div>

          {/* Pagination Controls */}
          <div className="pagination-bar">
            {activeTab === 'students' && (
              <>
                <span className="page-info">
                  Showing {filterStudents().length === 0 ? 0 : (currentPage.students - 1) * entriesPerPage + 1} to {Math.min(currentPage.students * entriesPerPage, filterStudents().length)} of {filterStudents().length} entries
                </span>
                <div className="page-buttons">
                  <button disabled={currentPage.students === 1} onClick={() => handlePageChange('students', 1)}>First</button>
                  <button disabled={currentPage.students === 1} onClick={() => handlePageChange('students', currentPage.students - 1)}>Prev</button>
                  <span className="page-number">Page {currentPage.students} of {getTotalPages(filterStudents().length) || 1}</span>
                  <button disabled={currentPage.students >= getTotalPages(filterStudents().length)} onClick={() => handlePageChange('students', currentPage.students + 1)}>Next</button>
                  <button disabled={currentPage.students >= getTotalPages(filterStudents().length)} onClick={() => handlePageChange('students', getTotalPages(filterStudents().length))}>Last</button>
                </div>
              </>
            )}
            {activeTab === 'wastelogs' && (
              <>
                <span className="page-info">
                  Showing {filterWasteLogs().length === 0 ? 0 : (currentPage.wasteLogs - 1) * entriesPerPage + 1} to {Math.min(currentPage.wasteLogs * entriesPerPage, filterWasteLogs().length)} of {filterWasteLogs().length} entries
                </span>
                <div className="page-buttons">
                  <button disabled={currentPage.wasteLogs === 1} onClick={() => handlePageChange('wasteLogs', 1)}>First</button>
                  <button disabled={currentPage.wasteLogs === 1} onClick={() => handlePageChange('wasteLogs', currentPage.wasteLogs - 1)}>Prev</button>
                  <span className="page-number">Page {currentPage.wasteLogs} of {getTotalPages(filterWasteLogs().length) || 1}</span>
                  <button disabled={currentPage.wasteLogs >= getTotalPages(filterWasteLogs().length)} onClick={() => handlePageChange('wasteLogs', currentPage.wasteLogs + 1)}>Next</button>
                  <button disabled={currentPage.wasteLogs >= getTotalPages(filterWasteLogs().length)} onClick={() => handlePageChange('wasteLogs', getTotalPages(filterWasteLogs().length))}>Last</button>
                </div>
              </>
            )}
            {activeTab === 'fines' && (
              <>
                <span className="page-info">
                  Showing {filterFines().length === 0 ? 0 : (currentPage.fines - 1) * entriesPerPage + 1} to {Math.min(currentPage.fines * entriesPerPage, filterFines().length)} of {filterFines().length} entries
                </span>
                <div className="page-buttons">
                  <button disabled={currentPage.fines === 1} onClick={() => handlePageChange('fines', 1)}>First</button>
                  <button disabled={currentPage.fines === 1} onClick={() => handlePageChange('fines', currentPage.fines - 1)}>Prev</button>
                  <span className="page-number">Page {currentPage.fines} of {getTotalPages(filterFines().length) || 1}</span>
                  <button disabled={currentPage.fines >= getTotalPages(filterFines().length)} onClick={() => handlePageChange('fines', currentPage.fines + 1)}>Next</button>
                  <button disabled={currentPage.fines >= getTotalPages(filterFines().length)} onClick={() => handlePageChange('fines', getTotalPages(filterFines().length))}>Last</button>
                </div>
              </>
            )}
          </div>
          </>}

          {activeSection === 'analytics' && (
            <div className="analytics-container">
              {/* KPI Summary Row - Same style as summary cards */}
              <div className="summary-cards" style={{marginBottom: '20px'}}>
                <div className="stat-card yellow">
                  <div className="stat-value">{summary?.total_waste_weight_kg || 0} Kg</div>
                  <div className="stat-label">TOTAL WASTE</div>
                </div>
                <div className="stat-card green">
                  <div className="stat-value">{summary?.total_waste_events || 0}</div>
                  <div className="stat-label">WASTE EVENTS</div>
                </div>
                <div className="stat-card red">
                  <div className="stat-value">Rs. {summary?.total_fine_amount || 0}</div>
                  <div className="stat-label">FINES COLLECTED</div>
                </div>
                <div className="stat-card cyan">
                  <div className="stat-value">{summary?.today_events || 0}</div>
                  <div className="stat-label">TODAY'S EVENTS</div>
                </div>
              </div>

              {/* Charts Row 1 */}
              <div className="charts-row">
                <div className="chart-card small">
                  <h3 className="chart-title">Waste Distribution</h3>
                  <div className="chart-wrapper">
                    <Doughnut
                      data={{
                        labels: ['Normal', 'Exceeded'],
                        datasets: [{
                          data: [analytics.wasteDistribution.normal, analytics.wasteDistribution.exceeded],
                          backgroundColor: ['#f5a623', '#003366'],
                          borderWidth: 0
                        }]
                      }}
                      options={{
                        responsive: true,
                        maintainAspectRatio: false,
                        cutout: '65%',
                        plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 10 } } } }
                      }}
                    />
                  </div>
                </div>

                <div className="chart-card medium">
                  <h3 className="chart-title">Department-wise Waste</h3>
                  <div className="chart-wrapper">
                    <Bar
                      data={{
                        labels: analytics.departmentWaste.map(d => d.department),
                        datasets: [{
                          label: 'Waste (g)',
                          data: analytics.departmentWaste.map(d => d.total_waste),
                          backgroundColor: '#003366'
                        }]
                      }}
                      options={{
                        responsive: true,
                        maintainAspectRatio: false,
                        plugins: { legend: { display: false } },
                        scales: {
                          y: { beginAtZero: true, grid: { display: false } },
                          x: { grid: { display: false }, ticks: { font: { size: 9 } } }
                        }
                      }}
                    />
                  </div>
                </div>

                <div className="chart-card medium">
                  <h3 className="chart-title">Daily Trend (7 Days)</h3>
                  <div className="chart-wrapper">
                    <Line
                      data={{
                        labels: analytics.dailyTrend.map(d => new Date(d.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })),
                        datasets: [{
                          label: 'Waste (g)',
                          data: analytics.dailyTrend.map(d => d.total_waste),
                          borderColor: '#f5a623',
                          backgroundColor: 'rgba(245, 166, 35, 0.1)',
                          fill: true,
                          tension: 0.4,
                          pointRadius: 3
                        }]
                      }}
                      options={{
                        responsive: true,
                        maintainAspectRatio: false,
                        plugins: { legend: { display: false } },
                        scales: {
                          y: { beginAtZero: true, grid: { color: '#eee' } },
                          x: { grid: { display: false } }
                        }
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* Charts Row 2 */}
              <div className="charts-row">
                <div className="chart-card medium">
                  <h3 className="chart-title">Top 5 Waste Contributors</h3>
                  <div className="chart-wrapper">
                    <Bar
                      data={{
                        labels: analytics.topWasters.map(d => d.name?.split(' ')[0] || d.name),
                        datasets: [{
                          label: 'Waste (g)',
                          data: analytics.topWasters.map(d => d.total_waste),
                          backgroundColor: '#dc3545'
                        }]
                      }}
                      options={{
                        indexAxis: 'y',
                        responsive: true,
                        maintainAspectRatio: false,
                        plugins: { legend: { display: false } },
                        scales: {
                          x: { beginAtZero: true, grid: { color: '#eee' } },
                          y: { grid: { display: false } }
                        }
                      }}
                    />
                  </div>
                </div>

                <div className="chart-card small">
                  <h3 className="chart-title">Mess Comparison</h3>
                  <div className="chart-wrapper">
                    <Bar
                      data={{
                        labels: analytics.deviceComparison.map(d => d.device_id),
                        datasets: [{
                          label: 'Waste (g)',
                          data: analytics.deviceComparison.map(d => d.total_waste),
                          backgroundColor: ['#003366', '#17a2b8']
                        }]
                      }}
                      options={{
                        responsive: true,
                        maintainAspectRatio: false,
                        plugins: { legend: { display: false } },
                        scales: {
                          y: { beginAtZero: true, grid: { display: false } },
                          x: { grid: { display: false } }
                        }
                      }}
                    />
                  </div>
                </div>

                <div className="chart-card medium">
                  <h3 className="chart-title">Monthly Fines</h3>
                  <div className="chart-wrapper">
                    <Line
                      data={{
                        labels: analytics.monthlyFines.map(d => d.month),
                        datasets: [{
                          label: 'Fines (Rs.)',
                          data: analytics.monthlyFines.map(d => d.total_fines),
                          borderColor: '#28a745',
                          backgroundColor: 'rgba(40, 167, 69, 0.1)',
                          fill: true,
                          tension: 0.4,
                          pointRadius: 3
                        }]
                      }}
                      options={{
                        responsive: true,
                        maintainAspectRatio: false,
                        plugins: { legend: { display: false } },
                        scales: {
                          y: { beginAtZero: true, grid: { color: '#eee' } },
                          x: { grid: { display: false } }
                        }
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>
      </main>

      <footer className="footer">
        <p>Food Waste Monitoring System | College Mess Management</p>
      </footer>
    </div>
  );
}

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/dashboard" element={localStorage.getItem('token') ? <Dashboard /> : <Navigate to="/login" />} />
        <Route path="*" element={<Navigate to="/dashboard" />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
