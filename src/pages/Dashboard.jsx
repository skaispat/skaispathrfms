import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import useAuthStore from '../store/authStore';
import {
  getDashboardUsers,
  getDashboardEmployeeLeaving,
  getDashboardOperationalData,
  getDashboardRecentVacancies,
  updateDashboardBirthdayWish
} from '../api/dashboardApi';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell,
  ResponsiveContainer,
  PieChart,
  Pie,
  AreaChart,
  Area
} from 'recharts';
import {
  Users,
  UserCheck,
  UserX,
  Clock,
  TrendingUp,
  FileText,
  Calendar,
  Briefcase,
  Activity,
  Layers,
  MapPin,
  Clock3,
  Search,
  Cake,
  Gift,
  Image as ImageIcon,
  PartyPopper,
  Loader2,
  Download
} from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import toast from 'react-hot-toast';
import dayjs from 'dayjs';
import UserDashboard from './UserDashboard';

const Dashboard = () => {
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const [loading, setLoading] = useState(true);

  const isAdmin = user && (user.Admin === 'Yes' || user.role === 'admin' || user.role === 'Admin');

  if (!isAdmin) {
    return <UserDashboard />;
  }

  const [totalEmployee, setTotalEmployee] = useState(0);
  const [activeEmployee, setActiveEmployee] = useState(0);
  const [monthlyHiringData, setMonthlyHiringData] = useState([]);
  const [departmentData, setDepartmentData] = useState([]);
  const [vacancies, setVacancies] = useState([]);

  // Operational widget state
  const [recentLeaves, setRecentLeaves] = useState([]);
  const [recentGatepasses, setRecentGatepasses] = useState([]);
  const [recentApplicants, setRecentApplicants] = useState([]);

  // Birthday & Anniversary state
  const [usersData, setUsersData] = useState([]);
  const [birthdayRecords, setBirthdayRecords] = useState([]);
  const [currentSlide, setCurrentSlide] = useState(0);
  const [currentTodaySlide, setCurrentTodaySlide] = useState(0);
  const [wishingRecordId, setWishingRecordId] = useState(null);

  // Attendance state
  const [presentList, setPresentList] = useState([]);
  const [lateList, setLateList] = useState([]);
  const [frequentLateList, setFrequentLateList] = useState([]);
  const [selectedLateEmployee, setSelectedLateEmployee] = useState(null);
  const [departments, setDepartments] = useState([]);
  const [selectedDepartment, setSelectedDepartment] = useState('All Departments');
  const [searchQuery, setSearchQuery] = useState('');
  const [presentLimit, setPresentLimit] = useState(10);
  const [lateLimit, setLateLimit] = useState(10);

  useEffect(() => {
    setPresentLimit(10);
    setLateLimit(10);
  }, [searchQuery, selectedDepartment]);
  // Helper to process distribution data
  const getDistribution = (data, key) => {
    const counts = {};
    data.forEach(item => {
      let val = item[key] ? item[key].trim() : 'Unknown';
      // Grouping logic
      if (val.toLowerCase().includes('approve')) val = 'Approved';
      else if (val.toLowerCase().includes('reject')) val = 'Rejected';
      else if (val.toLowerCase().includes('pending')) val = 'Pending HOD';

      counts[val] = (counts[val] || 0) + 1;
    });
    return Object.keys(counts).map(k => ({ name: k, value: counts[k] }));
  };

  useEffect(() => {
    const fetchDashboardData = async () => {
      try {
        setLoading(true);
        const today = new Date();
        const firstDayOfMonth = new Date(today.getFullYear(), today.getMonth(), 1).toISOString();
        const sixMonthsAgo = new Date(today.getFullYear(), today.getMonth() - 5, 1).toISOString();

        // 1. Fetch Users Data (Active & Total)
        // Each section below is fetched in its own try/catch so one failing source
        // (e.g. the biometric API) never blocks the others from rendering.
        let usersData = [];
        try {
          usersData = (await getDashboardUsers()) || [];
        } catch (usersError) {
          console.error("Users fetch failed:", usersError);
        }

        setUsersData(usersData);

        const total = usersData.length;
        const active = usersData.filter(u => u.is_active).length;

        setTotalEmployee(total);
        setActiveEmployee(active);

        // Department Distribution
        const depts = getDistribution(usersData.filter(u => u.is_active), 'department');
        setDepartmentData(depts);

        // Attendance section (biometric) — isolated so it never blocks other sections
        try {
          // Fetch Biometric API for current month
          const y = today.getFullYear();
          const m = String(today.getMonth() + 1).padStart(2, '0');
          const d = String(today.getDate()).padStart(2, '0');
          const todayStr = `${y}-${m}-${d}`;
          const firstDayStr = `${y}-${m}-01`;

          // Isolated so a biometric API failure doesn't block the rest of the dashboard (events, leaves, etc.)
          let apiData = [];
          try {
            const response = await fetch(`${import.meta.env.VITE_BIOMETRIC_API_URL}&FromDate=${firstDayStr}&ToDate=${todayStr}`);
            apiData = await response.json();
          } catch (biometricError) {
            console.error("Biometric API fetch failed:", biometricError);
          }

          const groupedApiData = {};
          const todayLogsByUserId = {};

          if (Array.isArray(apiData)) {
            apiData.forEach((log) => {
              if (!log.LogDate) return;
              const logDateOnly = log.LogDate.split('T')[0];

              // For monthly tracking
              if (!groupedApiData[log.UserId]) groupedApiData[log.UserId] = {};
              if (!groupedApiData[log.UserId][logDateOnly]) {
                groupedApiData[log.UserId][logDateOnly] = [];
              }
              groupedApiData[log.UserId][logDateOnly].push(log.LogDate);

              // For today's tracking
              if (logDateOnly === todayStr) {
                if (!todayLogsByUserId[log.UserId]) todayLogsByUserId[log.UserId] = [];
                todayLogsByUserId[log.UserId].push(log.LogDate);
              }
            });
          }

          const presentArr = [];
          const lateArr = [];
          const frequentLateArr = [];
          const uniqueDepts = new Set();

          usersData.filter(u => u.is_active).forEach(u => {
            if (!isAdmin && user && String(u.emp_id) !== String(user.emp_id)) return;
            if (u.department) uniqueDepts.add(u.department.trim());

            // Late cutoff in minutes: 10:30 for emp 501, 10:10 for everyone else
            const lateCutoffMins = String(u.emp_id) === '501' ? (10 * 60 + 30) : (10 * 60 + 10);

            const todayLogs = todayLogsByUserId[u.emp_id] || [];
            if (todayLogs.length > 0) {
              todayLogs.sort();
              const firstLog = todayLogs[0];
              const inTime = firstLog.split('T')[1].substring(0, 5); // HH:MM

              const [hr, min] = inTime.split(':').map(Number);
              const isLate = (hr * 60 + min) > lateCutoffMins;

              if (isLate) {
                const lateMins = (hr * 60 + min) - lateCutoffMins;
                let lateStr = `${lateMins} Min`;
                if (lateMins >= 60) lateStr = `${Math.floor(lateMins / 60)}h ${lateMins % 60}m`;
                lateArr.push({ ...u, inTime, lateStr });
              } else {
                presentArr.push({ ...u, inTime });
              }
            }

            // Frequent late logic
            const monthLogs = groupedApiData[u.emp_id] || {};
            let lateCount = 0;
            let lateDetails = [];
            Object.keys(monthLogs).forEach(dateStr => {
              const logs = monthLogs[dateStr];
              logs.sort();
              const firstLog = logs[0];
              const inTime = firstLog.split('T')[1].substring(0, 5);
              const [hr, min] = inTime.split(':').map(Number);
              const isLate = (hr * 60 + min) > lateCutoffMins;
              if (isLate) {
                lateCount++;
                const lateMins = (hr * 60 + min) - lateCutoffMins;
                let lateStr = `${lateMins} Min`;
                if (lateMins >= 60) lateStr = `${Math.floor(lateMins / 60)}h ${lateMins % 60}m`;
                lateDetails.push({ date: dateStr, inTime, lateStr });
              }
            });

            if (lateCount > 2) {
              lateDetails.sort((a, b) => new Date(b.date) - new Date(a.date));
              frequentLateArr.push({ ...u, lateCount, lateDetails });
            }
          });

          presentArr.sort((a, b) => a.inTime.localeCompare(b.inTime));
          lateArr.sort((a, b) => b.inTime.localeCompare(a.inTime));
          frequentLateArr.sort((a, b) => b.lateCount - a.lateCount);

          setPresentList(presentArr);
          setLateList(lateArr);
          setFrequentLateList(frequentLateArr);
          setDepartments([...uniqueDepts].sort());
        } catch (attendanceError) {
          console.error("Attendance processing failed:", attendanceError);
        }


        // 2. Fetch Employee Leaving Data
        let leavingData = [];
        try {
          leavingData = (await getDashboardEmployeeLeaving()) || [];
        } catch (leavingError) {
          console.error("Employee leaving fetch failed:", leavingError);
        }

        const currentMonthLeaves = leavingData.filter(l => {
          const d = l.actual_date || l.date_of_leaving;
          if (!d) return false;
          const date = new Date(d);
          return date.getMonth() === today.getMonth() && date.getFullYear() === today.getFullYear();
        }).length;

        // Removed setLeftThisMonth and setResignedEmployee

        // 3. Hiring vs Attrition Trends (Last 6 Months)
        const months = [];
        for (let i = 5; i >= 0; i--) {
          const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
          months.push({
            name: d.toLocaleString('default', { month: 'short' }),
            monthIndex: d.getMonth(),
            year: d.getFullYear(),
            hired: 0,
            left: 0
          });
        }

        usersData.forEach(user => {
          if (user.joining_date) {
            const jd = new Date(user.joining_date);
            const month = months.find(m => m.monthIndex === jd.getMonth() && m.year === jd.getFullYear());
            if (month) month.hired++;
          }
        });

        leavingData.forEach(l => {
          const dStr = l.actual_date || l.date_of_leaving;
          if (dStr) {
            const ld = new Date(dStr);
            const month = months.find(m => m.monthIndex === ld.getMonth() && m.year === ld.getFullYear());
            if (month) month.left++;
          }
        });

        setMonthlyHiringData(months);


        // 4. Fetch Recent Operational Data
        try {
          const { leavesRes, gatepassRes, applicantsRes, birthdaysRes } = await getDashboardOperationalData(isAdmin, user);

          if (leavesRes.error) console.error(leavesRes.error);
          else setRecentLeaves(leavesRes.data || []);

          if (gatepassRes.error) console.error(gatepassRes.error);
          else setRecentGatepasses(gatepassRes.data || []);

          if (applicantsRes.error) console.error(applicantsRes.error);
          else setRecentApplicants(applicantsRes.data || []);

          if (birthdaysRes.error) console.error(birthdaysRes.error);
          else setBirthdayRecords(birthdaysRes.data || []);
        } catch (operationalError) {
          console.error("Operational data fetch failed:", operationalError);
        }

        // 6. Fetch Recent Job Vacancies
        try {
          const jobsWithCounts = await getDashboardRecentVacancies();
          setVacancies(jobsWithCounts || []);
        } catch (vacanciesError) {
          console.error("Vacancies fetch failed:", vacanciesError);
        }

      } catch (error) {
        console.error("Error fetching dashboard data:", error);
      } finally {
        setLoading(false);
      }
    };

    fetchDashboardData();
  }, []);

  // Birthday logic
  const getUpcomingEvents = () => {
    const today = dayjs().startOf('day');
    const upcoming = [];

    birthdayRecords.forEach(record => {
      const userObj = usersData.find(emp => String(emp.emp_id) === String(record.emp_id));
      const empName = userObj?.full_name || 'Unknown Employee';

      if (record.date_of_birth) {
        const dobMonth = dayjs(record.date_of_birth).month();
        const dobDate = dayjs(record.date_of_birth).date();
        let thisYearDob = dayjs().month(dobMonth).date(dobDate).startOf('day');

        if (thisYearDob.isBefore(today)) {
          thisYearDob = thisYearDob.add(1, 'year');
        }

        const diffDays = thisYearDob.diff(today, 'day');
        if (diffDays >= 0 && diffDays <= 7) {
          upcoming.push({ ...record, type: 'Birthday', targetDate: thisYearDob, diffDays, empName });
        }
      }

      if (record.aniversary) {
        const annMonth = dayjs(record.aniversary).month();
        const annDate = dayjs(record.aniversary).date();
        let thisYearAnn = dayjs().month(annMonth).date(annDate).startOf('day');

        if (thisYearAnn.isBefore(today)) {
          thisYearAnn = thisYearAnn.add(1, 'year');
        }

        const diffDays = thisYearAnn.diff(today, 'day');
        if (diffDays >= 0 && diffDays <= 7) {
          upcoming.push({ ...record, type: 'Anniversary', targetDate: thisYearAnn, diffDays, empName });
        }
      }
    });

    return upcoming.sort((a, b) => a.diffDays - b.diffDays);
  };

  const upcomingEvents = getUpcomingEvents();
  const futureEventsCount = upcomingEvents.filter(e => e.diffDays > 0).length;
  const todaysEventsCount = upcomingEvents.filter(e => e.diffDays === 0).length;

  useEffect(() => {
    if (futureEventsCount > 1) {
      const timer = setInterval(() => {
        setCurrentSlide((prev) => (prev + 1) % futureEventsCount);
      }, 2000);
      return () => clearInterval(timer);
    }
  }, [futureEventsCount]);

  useEffect(() => {
    if (todaysEventsCount > 1) {
      const timer = setInterval(() => {
        setCurrentTodaySlide((prev) => (prev + 1) % todaysEventsCount);
      }, 3000);
      return () => clearInterval(timer);
    }
  }, [todaysEventsCount]);

  const formatDate = (dateStr) => {
    if (!dateStr) return '';
    return dayjs(dateStr).format('D MMMM YYYY');
  };

  const handleWish = async (record) => {
    if (!user || !user.full_name) return;
    setWishingRecordId(record.id);
    try {
      const column = record.type === 'Anniversary' ? 'anni_sent_by' : 'sent_by';
      let currentSentBy = record[column] || '';

      let sentByArray = [];
      if (typeof currentSentBy === 'string') {
        sentByArray = currentSentBy.split(',').map(s => s.trim()).filter(Boolean);
      } else if (Array.isArray(currentSentBy)) {
        sentByArray = currentSentBy;
      }

      if (sentByArray.includes(user.full_name.trim())) {
        return; // Already wished
      }

      const newSentBy = sentByArray.length > 0
        ? `${sentByArray.join(', ')}, ${user.full_name.trim()}`
        : user.full_name.trim();

      await updateDashboardBirthdayWish(record.id, column, newSentBy);



      // Update local state
      setBirthdayRecords(prev => prev.map(r =>
        r.id === record.id ? { ...r, [column]: newSentBy } : r
      ));
    } catch (error) {
      console.error(`Error updating ${record.type === 'Anniversary' ? 'anni_sent_by' : 'sent_by'}:`, error);
      alert("Failed to send wishes.");
    } finally {
      setWishingRecordId(null);
    }
  };

  const hasWished = (record) => {
    if (!user || !user.full_name) return false;
    const column = record.type === 'Anniversary' ? 'anni_sent_by' : 'sent_by';
    const sentBy = record[column];
    if (!sentBy) return false;

    let sentByArray = [];
    if (typeof sentBy === 'string') {
      sentByArray = sentBy.split(',').map(s => s.trim()).filter(Boolean);
    } else if (Array.isArray(sentBy)) {
      sentByArray = sentBy;
    }

    return sentByArray.includes(user.full_name.trim());
  };

  // Colors
  const COLORS = ['#6366f1', '#8b5cf6', '#ec4899', '#f43f5e', '#10b981', '#3b82f6', '#f59e0b', '#06b6d4'];
  const STATUS_COLORS = {
    'Approved': '#10B981',
    'Pending': '#FACC15',
    'Pending HOD': '#FACC15',
    'Pending HR': '#FACC15',
    'Rejected': '#EF4444',
    'Reject': '#EF4444',
    'Cancelled': '#6B7280',
    'Unknown': '#9CA3AF'
  };

  const filteredPresent = presentList.filter(u => {
    const matchDept = selectedDepartment === 'All Departments' || u.department === selectedDepartment;
    const matchSearch = u.full_name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      u.emp_id?.toString().toLowerCase().includes(searchQuery.toLowerCase());
    return matchDept && matchSearch;
  });

  const filteredLate = lateList.filter(u => {
    const matchDept = selectedDepartment === 'All Departments' || u.department === selectedDepartment;
    const matchSearch = u.full_name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      u.emp_id?.toString().toLowerCase().includes(searchQuery.toLowerCase());
    return matchDept && matchSearch;
  });

  const handlePresentScroll = (e) => {
    const { scrollTop, scrollHeight, clientHeight } = e.target;
    if (scrollHeight - scrollTop <= clientHeight + 50) {
      setPresentLimit(prev => Math.min(prev + 10, filteredPresent.length));
    }
  };

  const handleLateScroll = (e) => {
    const { scrollTop, scrollHeight, clientHeight } = e.target;
    if (scrollHeight - scrollTop <= clientHeight + 50) {
      setLateLimit(prev => Math.min(prev + 10, filteredLate.length));
    }
  };

  const exportFrequentLatePDF = () => {
    if (!frequentLateList || frequentLateList.length === 0) {
      toast.error('No frequent late records found to export.');
      return;
    }

    try {
      const doc = new jsPDF({
        orientation: 'landscape',
        unit: 'mm',
        format: 'a4'
      });

      const today = new Date();
      const currentMonthYear = today.toLocaleString('default', { month: 'long', year: 'numeric' });
      const generatedDateStr = dayjs().format('DD/MM/YYYY hh:mm A');

      // Title & Header
      doc.setFontSize(16);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(30, 41, 59);
      doc.text('Frequent Late Employees Report', 14, 15);

      // Metadata
      doc.setFontSize(9);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(100, 116, 139);
      doc.text(`Month: ${currentMonthYear}`, 14, 21);
      doc.text(`Generated on: ${generatedDateStr}  |  Total Frequent Late: ${frequentLateList.length}`, 14, 26);
      doc.text(`Criteria: More than 2 late entries in the current month (Arrival after 10:10 AM)`, 14, 31);

      const tableHeaders = [
        '#',
        'Emp ID',
        'Employee Name',
        'Department',
        'Designation',
        'Late Count',
        'Late Dates & In-Times'
      ];

      const tableData = frequentLateList.map((emp, index) => {
        const detailsStr = (emp.lateDetails || [])
          .map(d => `${dayjs(d.date).format('DD/MM')} (${d.inTime})`)
          .join(', ');

        return [
          index + 1,
          emp.emp_id || '-',
          emp.full_name || 'Unknown',
          emp.department || '-',
          emp.designation || '-',
          `${emp.lateCount} Days`,
          detailsStr || '-'
        ];
      });

      autoTable(doc, {
        head: [tableHeaders],
        body: tableData,
        startY: 36,
        margin: { top: 36, bottom: 16, left: 14, right: 14 },
        styles: {
          fontSize: 8.5,
          cellPadding: 2.5,
          overflow: 'linebreak',
          textColor: [30, 41, 59],
          valign: 'middle'
        },
        headStyles: {
          fillColor: [225, 29, 72], // Rose-600
          textColor: 255,
          fontStyle: 'bold',
          halign: 'left'
        },
        alternateRowStyles: {
          fillColor: [255, 241, 242] // Rose-50
        },
        columnStyles: {
          0: { cellWidth: 10, halign: 'center' },
          1: { cellWidth: 20 },
          2: { cellWidth: 45, fontStyle: 'bold' },
          3: { cellWidth: 35 },
          4: { cellWidth: 35 },
          5: { cellWidth: 25, halign: 'center', textColor: [225, 29, 72], fontStyle: 'bold' },
          6: { cellWidth: 'auto' }
        }
      });

      const totalPages = doc.internal.getNumberOfPages();
      for (let i = 1; i <= totalPages; i++) {
        doc.setPage(i);
        doc.setFontSize(8);
        doc.setTextColor(148, 163, 184);
        doc.text(
          `Page ${i} of ${totalPages}  |  Sarthak HR Management System`,
          doc.internal.pageSize.width / 2,
          doc.internal.pageSize.height - 8,
          { align: 'center' }
        );
      }

      doc.save(`frequent_late_employees_${dayjs().format('MMM_YYYY').toLowerCase()}.pdf`);
      toast.success('Frequent Late Employees PDF exported successfully!');
    } catch (err) {
      console.error('Error generating frequent late PDF:', err);
      toast.error('Failed to export PDF.');
    }
  };

  const exportLateTodayPDF = () => {
    const dataToExport = filteredLate;
    if (!dataToExport || dataToExport.length === 0) {
      toast.error('No late records found to export for today.');
      return;
    }

    try {
      const doc = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4'
      });

      const todayStr = dayjs().format('DD MMMM YYYY');
      const generatedDateStr = dayjs().format('DD/MM/YYYY hh:mm A');

      // Title & Header
      doc.setFontSize(16);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(30, 41, 59);
      doc.text('Late Today Attendance Report', 14, 15);

      // Metadata
      doc.setFontSize(9);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(100, 116, 139);
      doc.text(`Date: ${todayStr}`, 14, 21);
      doc.text(
        `Department: ${selectedDepartment}${searchQuery ? `  |  Search: "${searchQuery}"` : ''}`,
        14,
        26
      );
      doc.text(
        `Generated on: ${generatedDateStr}  |  Total Late Employees: ${dataToExport.length}`,
        14,
        31
      );

      const tableHeaders = [
        '#',
        'Emp ID',
        'Employee Name',
        'Department',
        'Designation',
        'In Time',
        'Late Duration'
      ];

      const tableData = dataToExport.map((emp, index) => [
        index + 1,
        emp.emp_id || '-',
        emp.full_name || 'Unknown',
        emp.department || '-',
        emp.designation || '-',
        emp.inTime || '-',
        emp.lateStr || '-'
      ]);

      autoTable(doc, {
        head: [tableHeaders],
        body: tableData,
        startY: 36,
        margin: { top: 36, bottom: 16, left: 14, right: 14 },
        styles: {
          fontSize: 8.5,
          cellPadding: 2.5,
          overflow: 'linebreak',
          textColor: [30, 41, 59],
          valign: 'middle'
        },
        headStyles: {
          fillColor: [225, 29, 72], // Rose-600
          textColor: 255,
          fontStyle: 'bold',
          halign: 'left'
        },
        alternateRowStyles: {
          fillColor: [255, 241, 242] // Rose-50
        },
        columnStyles: {
          0: { cellWidth: 10, halign: 'center' },
          1: { cellWidth: 20 },
          2: { cellWidth: 42, fontStyle: 'bold' },
          3: { cellWidth: 35 },
          4: { cellWidth: 35 },
          5: { cellWidth: 20, halign: 'center' },
          6: { cellWidth: 20, halign: 'center', textColor: [225, 29, 72], fontStyle: 'bold' }
        }
      });

      const totalPages = doc.internal.getNumberOfPages();
      for (let i = 1; i <= totalPages; i++) {
        doc.setPage(i);
        doc.setFontSize(8);
        doc.setTextColor(148, 163, 184);
        doc.text(
          `Page ${i} of ${totalPages}  |  Sarthak HR Management System`,
          doc.internal.pageSize.width / 2,
          doc.internal.pageSize.height - 8,
          { align: 'center' }
        );
      }

      doc.save(`late_today_${dayjs().format('YYYY-MM-DD')}.pdf`);
      toast.success('Late Today PDF exported successfully!');
    } catch (err) {
      console.error('Error generating late today PDF:', err);
      toast.error('Failed to export PDF.');
    }
  };

  const exportSingleEmployeeLatePDF = (emp) => {
    if (!emp || !emp.lateDetails || emp.lateDetails.length === 0) {
      toast.error('No late details available for this employee.');
      return;
    }

    try {
      const doc = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4'
      });

      const currentMonthYear = dayjs().format('MMMM YYYY');
      const generatedDateStr = dayjs().format('DD/MM/YYYY hh:mm A');

      // Title & Branding
      doc.setFontSize(16);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(30, 41, 59);
      doc.text('Employee Late History Report', 14, 15);

      // Metadata
      doc.setFontSize(9);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(100, 116, 139);
      doc.text(`Employee: ${emp.full_name || 'Unknown'} (ID: ${emp.emp_id || '-'})`, 14, 21);
      doc.text(
        `Department: ${emp.department || '-'}  |  Designation: ${emp.designation || '-'}`,
        14,
        26
      );
      doc.text(
        `Month: ${currentMonthYear}  |  Total Late Days: ${emp.lateCount}  |  Generated: ${generatedDateStr}`,
        14,
        31
      );

      const tableHeaders = ['#', 'Date', 'Day', 'In Time', 'Late Duration'];

      const tableData = emp.lateDetails.map((detail, idx) => {
        const dObj = dayjs(detail.date);
        return [
          idx + 1,
          dObj.format('DD MMMM YYYY'),
          dObj.format('dddd'),
          detail.inTime,
          `${detail.lateStr} Late`
        ];
      });

      autoTable(doc, {
        head: [tableHeaders],
        body: tableData,
        startY: 36,
        margin: { top: 36, bottom: 16, left: 14, right: 14 },
        styles: {
          fontSize: 9,
          cellPadding: 3,
          textColor: [30, 41, 59],
          valign: 'middle'
        },
        headStyles: {
          fillColor: [225, 29, 72], // Rose-600
          textColor: 255,
          fontStyle: 'bold'
        },
        alternateRowStyles: {
          fillColor: [255, 241, 242]
        },
        columnStyles: {
          0: { cellWidth: 12, halign: 'center' },
          1: { cellWidth: 45 },
          2: { cellWidth: 40 },
          3: { cellWidth: 35, halign: 'center' },
          4: { cellWidth: 40, halign: 'center', textColor: [225, 29, 72], fontStyle: 'bold' }
        }
      });

      const totalPages = doc.internal.getNumberOfPages();
      for (let i = 1; i <= totalPages; i++) {
        doc.setPage(i);
        doc.setFontSize(8);
        doc.setTextColor(148, 163, 184);
        doc.text(
          `Page ${i} of ${totalPages}  |  Sarthak HR Management System`,
          doc.internal.pageSize.width / 2,
          doc.internal.pageSize.height - 8,
          { align: 'center' }
        );
      }

      const safeName = (emp.full_name || 'employee').toLowerCase().replace(/[^a-z0-9]/g, '_');
      doc.save(`late_history_${safeName}_${dayjs().format('MMM_YYYY').toLowerCase()}.pdf`);
      toast.success(`Exported late history for ${emp.full_name}`);
    } catch (err) {
      console.error('Error exporting individual late PDF:', err);
      toast.error('Failed to export employee late PDF.');
    }
  };

  const todaysEvents = upcomingEvents.filter(e => e.diffDays === 0);
  const futureEvents = upcomingEvents.filter(e => e.diffDays > 0);

  if (loading) {
    return (
      <div className="p-2 sm:p-4 md:p-6 max-w-[1600px] mx-auto space-y-3 sm:space-y-5 min-h-screen font-sans bg-slate-50/30">

        {/* Header Skeleton */}
        <div className="flex items-center justify-between gap-1.5 mb-1 sm:mb-4 px-1 sm:px-0 animate-pulse">
          <div className="text-left space-y-2">
            <div className="h-6 sm:h-8 w-[180px] sm:w-[250px] bg-slate-200 rounded-md"></div>
            <div className="h-3 sm:h-4 w-[120px] sm:w-[150px] bg-slate-200 rounded-md"></div>
          </div>
          <div className="h-7 sm:h-9 w-24 sm:w-28 bg-white rounded-full shadow-sm border border-slate-200/60"></div>
        </div>

        {/* Stats Cards Skeleton */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-1.5 sm:gap-6">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="bg-white p-2.5 sm:p-6 rounded-2xl sm:rounded-3xl shadow-md border border-slate-200 flex flex-col justify-between animate-pulse">
              <div className="flex justify-between items-start mb-3 sm:mb-4">
                <div className="w-[34px] h-[34px] sm:w-[50px] sm:h-[50px] rounded-xl sm:rounded-2xl bg-slate-100 shadow-sm"></div>
                <div className="w-12 sm:w-16 h-4 sm:h-5 rounded-full bg-slate-100"></div>
              </div>
              <div>
                <div className="w-12 sm:w-16 h-6 sm:h-9 bg-slate-100 rounded-md mb-1 sm:mb-2"></div>
                <div className="w-20 sm:w-28 h-3 sm:h-4 bg-slate-100 rounded-md"></div>
              </div>
            </div>
          ))}
        </div>

        {/* Main Grid: Attendance Skeleton */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-1.5 sm:gap-6">

          {/* Today's In Skeleton */}
          <div className="bg-white p-3 sm:p-6 rounded-2xl sm:rounded-3xl shadow-md border border-slate-200 flex flex-col animate-pulse">
            <div className="flex items-center justify-between mb-4">
              <div className="h-5 sm:h-6 w-24 sm:w-32 bg-slate-200 rounded-md"></div>
              <div className="h-7 sm:h-8 w-28 sm:w-32 bg-slate-100 rounded-lg border border-slate-200"></div>
            </div>
            <div className="mb-4">
              <div className="h-9 sm:h-10 w-full bg-slate-50 rounded-lg border border-slate-200"></div>
            </div>
            <div className="space-y-3">
              {[1, 2, 3, 4].map((j) => (
                <div key={j} className="p-3 bg-white border border-slate-100 border-dashed rounded-xl flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 sm:gap-3 min-w-0 w-full">
                    <div className="w-10 h-10 rounded-full bg-slate-100 shrink-0"></div>
                    <div className="space-y-2 w-full max-w-[150px]">
                      <div className="w-full h-3 sm:h-4 bg-slate-100 rounded-md"></div>
                      <div className="w-2/3 h-2 sm:h-3 bg-slate-100 rounded-md"></div>
                    </div>
                  </div>
                  <div className="w-16 h-5 sm:h-6 rounded bg-slate-100 shrink-0"></div>
                </div>
              ))}
            </div>
          </div>

          {/* Late Today Skeleton */}
          <div className="bg-white p-3 sm:p-6 rounded-2xl sm:rounded-3xl shadow-md border border-slate-200 flex flex-col animate-pulse">
            <div className="mb-4">
              <div className="h-5 sm:h-6 w-24 sm:w-32 bg-slate-200 rounded-md"></div>
            </div>
            <div className="space-y-3 pt-1">
              {[1, 2, 3, 4, 5].map((j) => (
                <div key={j} className="p-3 bg-white border border-slate-100 border-dashed rounded-xl flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 sm:gap-3 min-w-0 w-full">
                    <div className="w-10 h-10 rounded-full bg-slate-100 shrink-0"></div>
                    <div className="space-y-2 w-full max-w-[180px]">
                      <div className="flex items-center gap-2">
                        <div className="w-1/2 h-3 sm:h-4 bg-slate-100 rounded-md"></div>
                        <div className="w-8 sm:w-12 h-3 sm:h-4 bg-slate-100 rounded-full"></div>
                      </div>
                      <div className="w-2/3 h-2 sm:h-3 bg-slate-100 rounded-md"></div>
                    </div>
                  </div>
                  <div className="w-16 h-5 sm:h-6 rounded bg-slate-100 shrink-0"></div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Department Chart Skeleton */}
        <div className="bg-white p-3 sm:p-6 rounded-2xl sm:rounded-3xl shadow-md border border-slate-200 animate-pulse mt-1.5 sm:mt-6">
          <div className="flex items-center gap-2 mb-6">
            <div className="w-8 sm:w-9 h-8 sm:h-9 rounded-lg bg-slate-100"></div>
            <div className="space-y-1.5 w-full max-w-[200px]">
              <div className="w-3/4 h-4 sm:h-5 bg-slate-200 rounded-md"></div>
              <div className="w-full h-2 sm:h-3 bg-slate-100 rounded-md"></div>
            </div>
          </div>
          <div className="h-[200px] sm:h-[280px] w-full bg-slate-50 rounded-xl"></div>
        </div>

        {/* Grid 1: Recent Leaves & Gate Passes Skeleton */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 mt-6">
          {[1, 2].map((i) => (
            <div key={i} className="bg-white p-3 sm:p-6 rounded-2xl sm:rounded-3xl shadow-md border border-slate-200 flex flex-col animate-pulse">
              <div className="flex items-center gap-2 mb-6">
                <div className="w-8 sm:w-9 h-8 sm:h-9 rounded-lg bg-slate-100"></div>
                <div className="space-y-1.5 w-full max-w-[200px]">
                  <div className="w-3/4 h-4 sm:h-5 bg-slate-200 rounded-md"></div>
                  <div className="w-full h-2 sm:h-3 bg-slate-100 rounded-md"></div>
                </div>
              </div>
              <div className="space-y-3">
                {[1, 2, 3].map((j) => (
                  <div key={j} className="p-3 bg-slate-50 border border-slate-100 rounded-xl flex items-center justify-between">
                    <div className="space-y-2 w-full max-w-[150px]">
                      <div className="w-full h-3 sm:h-4 bg-slate-200 rounded-md"></div>
                      <div className="w-2/3 h-2 sm:h-3 bg-slate-200 rounded-md"></div>
                    </div>
                    <div className="w-16 h-4 sm:h-5 rounded-full bg-slate-200"></div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        {/* Grid 2: Job Vacancies Skeleton */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 mt-6">
          <div className="bg-white p-3 sm:p-6 rounded-2xl sm:rounded-3xl shadow-md border border-slate-200 flex flex-col animate-pulse">
            <div className="flex items-center gap-2 mb-6">
              <div className="w-8 sm:w-9 h-8 sm:h-9 rounded-lg bg-slate-100"></div>
              <div className="space-y-1.5 w-full max-w-[200px]">
                <div className="w-3/4 h-4 sm:h-5 bg-slate-200 rounded-md"></div>
                <div className="w-full h-2 sm:h-3 bg-slate-100 rounded-md"></div>
              </div>
            </div>
            <div className="space-y-3">
              {[1, 2, 3].map((j) => (
                <div key={j} className="p-4 rounded-2xl border border-slate-100/50 bg-slate-50/50 flex justify-between items-center">
                  <div className="space-y-2 w-full max-w-[150px]">
                    <div className="w-full h-4 sm:h-5 bg-slate-200 rounded-md"></div>
                    <div className="w-3/4 h-3 sm:h-4 bg-slate-200 rounded-md"></div>
                  </div>
                  <div className="w-16 h-6 sm:h-8 rounded bg-slate-200"></div>
                </div>
              ))}
            </div>
          </div>
        </div>

      </div>
    );
  }

  return (
    <div className="p-2 sm:p-4 md:p-6 max-w-[1600px] mx-auto space-y-3 sm:space-y-5 min-h-screen font-sans bg-slate-50/30">
      {/* Header */}
      <div className="flex items-center justify-between gap-1.5 mb-1 sm:mb-4 px-1 sm:px-0">
        <div className="text-left">
          <h1 className="text-xl sm:text-2xl font-extrabold text-[#800000] tracking-tight">Dashboard Overview</h1>
          <p className="text-slate-600 text-xs sm:text-base mt-0.5 font-semibold">Welcome back! SKA HR System</p>
        </div>
        <div className="flex items-center gap-1 px-2 py-1 sm:px-4 sm:py-2 bg-white rounded-full shadow-sm border border-slate-200/60 flex-shrink-0">
          <Calendar size={12} className="text-slate-400 sm:w-4 sm:h-4" />
          <span className="text-[10px] sm:text-sm font-bold text-slate-700">
            {new Date().toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: '2-digit' })}
          </span>
        </div>
      </div>

      {/* Stats Cards */}
      {isAdmin && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-1.5 sm:gap-6">
          <StatCard
            title="Total Employees"
            value={totalEmployee}
            icon={Users}
            trend="+2.5%"
            trendUp={true}
            color="indigo"
          />
          <StatCard
            title="Active Employees"
            value={activeEmployee}
            icon={UserCheck}
            trend="Stable"
            trendUp={true}
            color="emerald"
          />
          <div className="col-span-2 bg-white p-3 sm:p-4 rounded-2xl sm:rounded-3xl shadow-md border border-slate-200 flex flex-col h-[110px] sm:h-[174px]">
            <div className="flex items-center justify-between mb-2 gap-1.5">
              <h3 className="text-xs sm:text-sm font-bold text-slate-800 flex items-center gap-1.5 sm:gap-2 truncate">
                <Clock className="text-rose-500 w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span className="truncate">Frequent Late Employees</span>
              </h3>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={exportFrequentLatePDF}
                  title="Export Frequent Late Employees to PDF"
                  className="inline-flex items-center gap-1 px-2 py-0.5 sm:px-2.5 sm:py-1 text-[10px] sm:text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-all shadow-xs active:scale-95 cursor-pointer"
                >
                  <Download size={12} className="shrink-0" />
                  <span className="hidden sm:inline">Export PDF</span>
                </button>
                <span className="bg-rose-100 text-rose-700 text-[10px] sm:text-xs font-bold px-2 py-0.5 rounded-full">{frequentLateList.length}</span>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto custom-scrollbar pr-1 grid grid-cols-2 gap-2 content-start">
              {frequentLateList.length > 0 ? frequentLateList.map((emp) => (
                <div
                  key={emp.emp_id}
                  onClick={() => setSelectedLateEmployee(emp)}
                  className="flex items-center justify-between bg-slate-50 p-1.5 sm:p-2 rounded-xl border border-slate-100 hover:bg-slate-100 hover:shadow-sm cursor-pointer transition-colors"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {emp.profile_picture ? (
                      <img src={emp.profile_picture} alt={emp.full_name} className="w-6 h-6 sm:w-8 sm:h-8 rounded-full object-cover flex-shrink-0" />
                    ) : (
                      <div className="w-6 h-6 sm:w-8 sm:h-8 rounded-full bg-rose-50 flex items-center justify-center text-rose-600 font-bold text-[10px] sm:text-xs flex-shrink-0">
                        {emp.full_name?.charAt(0) || 'U'}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <h4 className="text-[10px] sm:text-xs font-bold text-slate-800 whitespace-nowrap overflow-hidden">{emp.full_name}</h4>
                      <p className="text-[9px] sm:text-[10px] text-slate-500 truncate">{emp.department}</p>
                    </div>
                  </div>
                  <div className="flex-shrink-0 ml-1">
                    <span className="text-[9px] sm:text-[10px] font-bold text-rose-600 bg-rose-50 px-1.5 py-0.5 rounded-md">{emp.lateCount} Lates</span>
                  </div>
                </div>
              )) : (
                <div className="col-span-2 flex items-center justify-center h-full min-h-[40px] text-slate-400 text-[10px] sm:text-xs font-medium">
                  No frequent late comers this month
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Main Grid: Attendance */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-1.5 sm:gap-6">

        {/* Today's In UI - 1 Col */}
        <div className="bg-white p-3 sm:p-6 rounded-2xl sm:rounded-3xl shadow-md border border-slate-200 flex flex-col">
          <div className="mb-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base sm:text-lg font-extrabold text-slate-800 tracking-tight">{isAdmin ? "Today's In" : "My Attendance Today"}</h3>
              {isAdmin && (
                <select
                  value={selectedDepartment}
                  onChange={(e) => setSelectedDepartment(e.target.value)}
                  className="text-xs font-semibold bg-white border border-slate-200 text-slate-700 py-1.5 px-2 sm:px-3 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer shadow-sm hover:bg-slate-50 transition-colors"
                >
                  <option value="All Departments">All Departments</option>
                  {departments.map(d => <option key={d} value={d}>{d}</option>)}
                </select>
              )}
            </div>
            {isAdmin && (
              <div className="relative mt-3">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search ID or Name"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full text-xs font-semibold bg-slate-50 border border-slate-200 text-slate-700 py-2 pl-9 pr-3 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 shadow-sm"
                />
              </div>
            )}
          </div>

          <div
            className="flex-1 overflow-y-auto custom-scrollbar pr-2 space-y-3"
            style={{ maxHeight: '420px' }}
            onScroll={handlePresentScroll}
          >
            {/* On Time Present List */}
            {filteredPresent.slice(0, presentLimit).map(emp => (
              <div key={emp.emp_id} className="p-3 bg-white border border-slate-100 border-dashed rounded-xl flex items-center justify-between hover:shadow-sm transition-shadow gap-2">
                <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                  {emp.profile_picture ? (
                    <img src={emp.profile_picture} alt={emp.full_name} className="w-10 h-10 rounded-full object-cover shadow-sm flex-shrink-0" />
                  ) : (
                    <div className="w-10 h-10 rounded-full bg-indigo-50 flex items-center justify-center text-indigo-600 font-bold text-sm shadow-sm flex-shrink-0">
                      {emp.full_name?.charAt(0) || 'U'}
                    </div>
                  )}
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-slate-800 truncate">{emp.full_name}</h4>
                    <p className="text-xs text-slate-500 font-medium truncate">{emp.designation}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
                  <Clock3 size={14} className="text-slate-400 hidden sm:block" />
                  <span className="px-2 py-1 bg-emerald-500 text-white text-[11px] font-bold rounded flex items-center gap-1 shadow-sm whitespace-nowrap">
                    <span className="w-1 h-1 bg-white rounded-full flex-shrink-0"></span>
                    {emp.inTime}
                  </span>
                </div>
              </div>
            ))}

            {filteredPresent.length === 0 && (
              <div className="text-center py-12 text-slate-400 text-sm font-medium">
                <Clock3 size={32} className="mx-auto mb-2 opacity-30" />
                No punctual logs found
              </div>
            )}
          </div>
        </div>

        {/* Late UI - 1 Col */}
        <div className="bg-white p-3 sm:p-6 rounded-2xl sm:rounded-3xl shadow-md border border-slate-200 flex flex-col">
          <div className="mb-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-base sm:text-lg font-extrabold text-slate-800 tracking-tight">{isAdmin ? "Late Today" : "My Late Log"}</h3>
                <span className="bg-rose-100 text-rose-700 text-xs font-bold px-2 py-0.5 rounded-full">
                  {filteredLate.length}
                </span>
              </div>
              <button
                type="button"
                onClick={exportLateTodayPDF}
                title="Export Today's Late Employees to PDF"
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-all shadow-xs active:scale-95 cursor-pointer"
              >
                <Download size={13} className="shrink-0" />
                <span>Export PDF</span>
              </button>
            </div>
          </div>

          <div
            className="flex-1 overflow-y-auto custom-scrollbar pr-2 space-y-3"
            style={{ maxHeight: '420px' }}
            onScroll={handleLateScroll}
          >
            {/* Late Section */}
            {filteredLate.slice(0, lateLimit).map(emp => (
              <div key={emp.emp_id} className="p-3 bg-white border border-slate-100 border-dashed rounded-xl flex items-center justify-between hover:shadow-sm transition-shadow gap-2">
                <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                  {emp.profile_picture ? (
                    <img src={emp.profile_picture} alt={emp.full_name} className="w-10 h-10 rounded-full object-cover shadow-sm flex-shrink-0" />
                  ) : (
                    <div className="w-10 h-10 rounded-full bg-indigo-50 flex items-center justify-center text-indigo-600 font-bold text-sm shadow-sm flex-shrink-0">
                      {emp.full_name?.charAt(0) || 'U'}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 sm:gap-2">
                      <h4 className="text-sm font-bold text-slate-800 truncate">{emp.full_name}</h4>
                      <span className="px-1.5 py-0.5 bg-rose-600 text-white text-[9px] font-bold rounded flex items-center gap-0.5 shadow-sm whitespace-nowrap flex-shrink-0">
                        <Clock size={10} className="flex-shrink-0" /> {emp.lateStr}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 font-medium mt-0.5 truncate">{emp.designation}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
                  <Clock3 size={14} className="text-slate-400 hidden sm:block" />
                  <span className="px-2 py-1 bg-emerald-500 text-white text-[11px] font-bold rounded flex items-center gap-1 shadow-sm whitespace-nowrap">
                    <span className="w-1 h-1 bg-white rounded-full flex-shrink-0"></span>
                    {emp.inTime}
                  </span>
                </div>
              </div>
            ))}

            {filteredLate.length === 0 && (
              <div className="text-center py-12 text-slate-400 text-sm font-medium">
                <Clock3 size={32} className="mx-auto mb-2 opacity-30" />
                No late logs found
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Department Chart - Full Width */}
      {isAdmin && (
        <div className="bg-white p-3 sm:p-6 rounded-2xl sm:rounded-3xl shadow-md border border-slate-200">
          <div className="mb-6 flex items-center gap-2">
            <div className="p-2 bg-purple-50 rounded-lg">
              <Layers size={18} className="text-purple-600" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-bold text-slate-800">Department Overview</h3>
              <p className="text-xs sm:text-sm text-slate-600 font-semibold">Employee distribution by department</p>
            </div>
          </div>
          <div className="h-[280px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={departmentData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis
                  dataKey="name"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#64748b', fontSize: 11, fontWeight: 500 }}
                  dy={10}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#94a3b8', fontSize: 11, fontWeight: 500 }}
                />
                <Tooltip
                  cursor={{ fill: '#f8fafc', opacity: 0.5 }}
                  contentStyle={{ backgroundColor: '#fff', borderRadius: '12px', border: 'none', boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1)' }}
                />
                <Bar dataKey="value" name="Employees" radius={[6, 6, 0, 0]} barSize={45}>
                  {departmentData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={COLORS[(index + 3) % COLORS.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Grid 1: Recent Leaves & Gate Passes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 mt-6">
        {/* Recent Leaves Card */}
        <div className="bg-white p-3 sm:p-6 rounded-2xl sm:rounded-3xl shadow-md border border-slate-200 flex flex-col">
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-2">
              <div className="p-1.5 sm:p-2 bg-indigo-50 rounded-lg">
                <Calendar size={18} className="text-indigo-600" />
              </div>
              <div>
                <h3 className="text-base sm:text-lg font-bold text-slate-800">Recent Leaves</h3>
                <p className="text-xs sm:text-sm text-slate-600 font-semibold">Latest leave requests</p>
              </div>
            </div>
          </div>
          <div className="flex-1 space-y-3">
            {recentLeaves.length > 0 ? (
              recentLeaves.map((leave, index) => (
                <div key={index} className="p-3 bg-slate-50 border border-slate-100 rounded-xl flex items-center justify-between hover:shadow-sm transition-shadow">
                  <div className="min-w-0 pr-2">
                    <h4 className="text-sm font-bold text-slate-800 truncate">{leave.employee_name}</h4>
                    <p className="text-xs text-slate-500 font-medium truncate">{leave.leave_type} • {leave.leave_date_start ? new Date(leave.leave_date_start).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : 'N/A'}</p>
                  </div>
                  <span className={`px-2 py-1 flex-shrink-0 text-[10px] font-bold rounded-full ${leave.status === 'Approved' ? 'bg-emerald-100 text-emerald-700' :
                    leave.status?.includes('Reject') ? 'bg-rose-100 text-rose-700' :
                      'bg-amber-100 text-amber-700'
                    }`}>
                    {leave.status === 'Pending' || leave.status === 'Pending HOD' ? 'Pending HOD' : leave.status}
                  </span>
                </div>
              ))
            ) : (
              <p className="text-sm text-slate-500 text-center py-4">No recent leaves</p>
            )}
          </div>
          {recentLeaves.length > 0 && (
            <button onClick={() => navigate('/leave-management')} className="w-full mt-4 py-2.5 text-xs font-bold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl transition-colors">
              View All Leaves
            </button>
          )}
        </div>

        {/* Recent Gate Passes Card */}
        <div className="bg-white p-3 sm:p-6 rounded-2xl sm:rounded-3xl shadow-md border border-slate-200 flex flex-col">
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-2">
              <div className="p-1.5 sm:p-2 bg-emerald-50 rounded-lg">
                <MapPin size={18} className="text-emerald-600" />
              </div>
              <div>
                <h3 className="text-base sm:text-lg font-bold text-slate-800">Recent Gate Passes</h3>
                <p className="text-xs sm:text-sm text-slate-600 font-semibold">Latest out-of-office logs</p>
              </div>
            </div>
          </div>
          <div className="flex-1 space-y-3">
            {recentGatepasses.length > 0 ? (
              recentGatepasses.map((gp, index) => (
                <div key={index} className="p-3 bg-slate-50 border border-slate-100 rounded-xl flex items-center justify-between hover:shadow-sm transition-shadow">
                  <div className="min-w-0 pr-2">
                    <h4 className="text-sm font-bold text-slate-800 truncate">{gp.emp_name}</h4>
                    <p className="text-xs text-slate-500 font-medium truncate">{gp.place_reason_to_visit} • {gp.timestamp ? new Date(gp.timestamp).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : 'N/A'}</p>
                  </div>
                  <span className={`px-2 py-1 flex-shrink-0 text-[10px] font-bold rounded-full ${gp.status === 'Approved' ? 'bg-emerald-100 text-emerald-700' :
                    gp.status?.includes('Reject') ? 'bg-rose-100 text-rose-700' :
                      'bg-amber-100 text-amber-700'
                    }`}>
                    {gp.status === 'Pending' || gp.status === 'Pending HOD' ? 'Pending HOD' : gp.status}
                  </span>
                </div>
              ))
            ) : (
              <p className="text-sm text-slate-500 text-center py-4">No recent gate passes</p>
            )}
          </div>
          {recentGatepasses.length > 0 && (
            <button onClick={() => navigate('/gate-pass')} className="w-full mt-4 py-2.5 text-xs font-bold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl transition-colors">
              View All Gate Passes
            </button>
          )}
        </div>
      </div>

      {/* Grid 2: Job Vacancies & Applicants */}
      {isAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 mt-6">

          {/* Job Vacancies Widget */}
          <div className="bg-white p-3 sm:p-6 rounded-2xl sm:rounded-3xl shadow-md border border-slate-200 flex flex-col">
            <div className="flex items-center justify-between mb-6">
              <div className="flex items-center gap-2">
                <div className="p-1.5 sm:p-2 bg-blue-50 rounded-lg">
                  <Briefcase size={18} className="text-blue-600" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-bold text-slate-800">Job Openings</h3>
                  <p className="text-xs sm:text-sm text-slate-600 font-semibold">Recent vacancies</p>
                </div>
              </div>
            </div>

            <div className="flex-1 space-y-3">
              {vacancies.length > 0 ? (
                vacancies.map((job, index) => (
                  <div key={index} className="p-4 rounded-2xl border border-slate-100/50 bg-slate-50/50 flex justify-between items-center hover:bg-white hover:shadow-md hover:shadow-slate-200/50 hover:border-slate-100 transition-all cursor-default">
                    <div>
                      <h4 className="text-sm font-bold text-slate-800">{job.post}</h4>
                      <div className="flex items-center gap-2 mt-1">
                        <span className="text-[10px] font-medium text-slate-500 bg-white px-1.5 py-0.5 rounded border border-slate-100">{job.department}</span>
                        <span className="text-[10px] font-medium text-slate-400">{job.number_of_posts} posts</span>
                        <span className="text-[10px] font-medium text-slate-400">• {job.timestamp ? new Date(job.timestamp).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : 'N/A'}</span>
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1.5">
                      <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-100">{job.applied_count} Applied</span>
                    </div>
                  </div>
                ))
              ) : (
                <div className="flex flex-col items-center justify-center h-48 text-slate-300">
                  <Briefcase size={40} className="mb-2 opacity-50" />
                  <p className="text-sm font-medium">No open vacancies</p>
                </div>
              )}
            </div>
            {vacancies.length > 0 && (
              <button
                onClick={() => navigate('/job-vacancy')}
                className="w-full mt-4 py-2 text-xs font-semibold text-blue-600 bg-blue-50 hover:bg-blue-100 rounded-xl transition-colors"
              >
                View All Jobs
              </button>
            )}
          </div>

          {/* Recent Applicants Card */}
          <div className="bg-white p-3 sm:p-6 rounded-2xl sm:rounded-3xl shadow-md border border-slate-200 flex flex-col">
            <div className="flex items-center justify-between mb-6">
              <div className="flex items-center gap-2">
                <div className="p-1.5 sm:p-2 bg-purple-50 rounded-lg">
                  <Users size={18} className="text-purple-600" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-bold text-slate-800">Recent Applicants</h3>
                  <p className="text-xs sm:text-sm text-slate-600 font-semibold">Latest job inquiries</p>
                </div>
              </div>
            </div>
            <div className="flex-1 space-y-3">
              {recentApplicants.length > 0 ? (
                recentApplicants.map((applicant, index) => (
                  <div key={index} className="p-3 bg-slate-50 border border-slate-100 rounded-xl flex items-center justify-between hover:shadow-sm transition-shadow">
                    <div className="min-w-0 pr-2">
                      <h4 className="text-sm font-bold text-slate-800 truncate">{applicant.candidate_name}</h4>
                      <p className="text-xs text-slate-500 font-medium truncate">{applicant.post} • {applicant.candidate_experience || 'Fresher'} • {applicant.created_at ? new Date(applicant.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : 'N/A'}</p>
                    </div>
                    <span className={`px-2 py-1 flex-shrink-0 text-[10px] font-bold rounded-full bg-slate-200 text-slate-700`}>
                      Pending
                    </span>
                  </div>
                ))
              ) : (
                <p className="text-sm text-slate-500 text-center py-4">No recent applicants</p>
              )}
            </div>
            {recentApplicants.length > 0 && (
              <button onClick={() => navigate('/job-applications')} className="w-full mt-4 py-2.5 text-xs font-bold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl transition-colors">
                View All Applicants
              </button>
            )}
          </div>

        </div>
      )}

      {/* Grid 3: Birthdays & Anniversaries */}
      {(todaysEvents.length > 0 || futureEvents.length > 0) && (
        <div className="bg-white p-4 sm:p-6 rounded-2xl sm:rounded-3xl shadow-md border border-slate-200 mt-6 flex flex-col xl:flex-row gap-6 xl:gap-8">

          {/* Today's Events */}
          <div className={`w-full ${futureEvents.length > 0 ? 'xl:flex-[6]' : ''}`}>
            {todaysEvents.length > 0 ? (
              <div>
                <h3 className="text-lg font-bold text-slate-800 mb-4 px-1">Today's Events</h3>
                <div className="flex flex-col gap-4 sm:gap-6 relative">
                  {(() => {
                    const record = todaysEvents[currentTodaySlide] || todaysEvents[0];
                    const isBirthday = record.type === 'Birthday';
                    return (
                      <React.Fragment key={currentTodaySlide}>
                        <style>{`@keyframes fadeSlideInToday { from { opacity: 0; transform: translateX(20px); } to { opacity: 1; transform: translateX(0); } }`}</style>
                        <div className="bg-white rounded-2xl shadow-sm hover:shadow-md transition-shadow border border-slate-200 overflow-hidden flex flex-col sm:flex-row group relative" style={{ animation: 'fadeSlideInToday 0.6s cubic-bezier(0.16, 1, 0.3, 1)' }}>
                          {/* LEFT SIDE: Photo */}
                          <div className="w-full sm:w-[35%] shrink-0 bg-slate-50 relative flex items-center justify-center border-b sm:border-b-0 sm:border-r border-slate-100 min-h-[160px] sm:min-h-[200px]">
                            {record.photo ? (
                              <img
                                src={record.photo}
                                alt={record.empName}
                                className="w-full h-48 sm:h-full sm:absolute sm:inset-0 object-cover cursor-default transition-transform"
                              />
                            ) : (
                              <div className="w-full h-full absolute inset-0 bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center">
                                <div className="w-20 h-20 rounded-full border-4 border-white shadow-md bg-white/20 flex items-center justify-center text-white backdrop-blur-sm">
                                  <ImageIcon size={28} />
                                </div>
                              </div>
                            )}
                          </div>

                          {/* RIGHT SIDE: Details */}
                          <div className="p-4 sm:p-6 flex-1 flex flex-col justify-center">
                            <h2 className="text-2xl sm:text-3xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-pink-500 to-violet-600 mb-1 sm:mb-2 tracking-tight">
                              {isBirthday ? "Happy Birthday!" : "Happy Anniversary!"}
                            </h2>
                            <h3 className="font-bold text-slate-800 text-xl sm:text-2xl leading-tight">{record.empName}</h3>

                            <button
                              onClick={() => !hasWished(record) && handleWish(record)}
                              disabled={hasWished(record) || wishingRecordId === record.id}
                              className={`mt-3 sm:mt-4 self-start font-bold text-xs sm:text-sm px-4 py-2 rounded-xl shadow-sm transition-all flex items-center gap-2 active:scale-95 ${hasWished(record)
                                ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                                : wishingRecordId === record.id
                                  ? 'bg-indigo-400 text-white cursor-not-allowed'
                                  : 'bg-gradient-to-r from-pink-500 to-violet-600 hover:opacity-90 text-white'
                                }`}>
                              {wishingRecordId === record.id ? (
                                <Loader2 size={16} className="animate-spin" />
                              ) : (
                                <PartyPopper size={16} />
                              )}
                              {wishingRecordId === record.id ? "Sending..." : hasWished(record) ? "Wishes Sent!" : `Wish ${isBirthday ? "Happy Birthday" : "Happy Anniversary"}`}
                            </button>
                          </div>
                        </div>
                      </React.Fragment>
                    );
                  })()}

                  {todaysEvents.length > 1 && (
                    <div className="flex items-center justify-center gap-2 mt-1 mb-2">
                      {todaysEvents.map((_, idx) => (
                        <button
                          key={idx}
                          onClick={() => setCurrentTodaySlide(idx)}
                          className={`h-2 rounded-full transition-all duration-300 ${currentTodaySlide === idx ? 'bg-pink-500 w-6' : 'bg-slate-200 w-2 hover:bg-slate-300'}`}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="text-center py-8 text-slate-500 bg-white rounded-xl shadow-sm border border-slate-200 h-full flex flex-col justify-center items-center">
                <PartyPopper size={40} className="text-slate-300 mb-3" />
                <h3 className="text-lg font-bold text-slate-800 mb-1">No Events Today</h3>
                <p className="text-sm font-medium">There are no birthdays or anniversaries today.</p>
              </div>
            )}
          </div>

          {/* Upcoming Events */}
          {futureEvents.length > 0 && (
            <div className="w-full xl:flex-[4] border-t xl:border-t-0 xl:border-l border-slate-200/60 pt-4 sm:pt-6 xl:pt-0 xl:pl-8">
              <h3 className="text-lg font-bold text-slate-800 mb-4 sm:mb-6 px-1 flex items-center gap-2">
                <Calendar size={18} className="text-indigo-600" />
                Upcoming Events
              </h3>

              {/* Auto-Slider Card */}
              <div className="w-full sm:max-w-md xl:max-w-none">
                {(() => {
                  const record = futureEvents[currentSlide] || futureEvents[0];

                  return (
                    <React.Fragment key={currentSlide}>
                      <style>{`@keyframes fadeSlideIn { from { opacity: 0; transform: translateX(10px); } to { opacity: 1; transform: translateX(0); } }`}</style>
                      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 xl:p-0 flex items-center xl:flex-col xl:items-stretch gap-4 xl:gap-0 relative overflow-hidden transition-all duration-300" style={{ animation: 'fadeSlideIn 0.6s cubic-bezier(0.16, 1, 0.3, 1)' }}>
                        {record.photo ? (
                          <img src={record.photo} alt={record.empName} className="w-12 h-12 xl:w-full xl:h-56 xl:rounded-none xl:border-0 rounded-lg border border-slate-100 shadow-sm object-cover shrink-0" />
                        ) : (
                          <div className="w-12 h-12 xl:w-full xl:h-56 xl:rounded-none xl:border-0 rounded-lg border border-slate-100 shadow-sm bg-slate-50 flex items-center justify-center text-slate-400 shrink-0">
                            <ImageIcon className="w-5 h-5 xl:w-12 xl:h-12 text-slate-300" />
                          </div>
                        )}
                        <div className="flex-1 min-w-0 xl:p-6 bg-white xl:border-t border-slate-100">
                          <p className="text-[10px] xl:text-xs font-bold text-indigo-600 uppercase tracking-wider mb-0.5 xl:mb-1.5">{record.type === 'Birthday' ? 'Upcoming Birthday' : 'Upcoming Anniversary'}</p>
                          <h4 className="font-bold text-slate-900 text-sm xl:text-xl truncate">{record.empName}</h4>
                          <p className="text-xs xl:text-sm text-slate-500 mt-0.5 xl:mt-2 flex items-center gap-1.5">
                            <Calendar className="w-3 h-3 xl:w-4 xl:h-4 text-slate-400" />
                            {dayjs(record.targetDate).format('DD MMM YYYY')} • In {record.diffDays} Days
                          </p>
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })()}

                {futureEvents.length > 1 && (
                  <div className="flex items-center gap-1.5 mt-4 px-1">
                    {futureEvents.map((_, idx) => (
                      <button
                        key={idx}
                        onClick={() => setCurrentSlide(idx)}
                        className={`h-1.5 rounded-full transition-all duration-300 ${currentSlide === idx ? 'bg-indigo-600 w-4' : 'bg-slate-200 w-1.5 hover:bg-slate-300'}`}
                      />
                    ))}
                  </div>
                )}
              </div>

            </div>
          )}
        </div>
      )}
      {/* Late Employee Details Modal */}
      {selectedLateEmployee && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center z-50 p-4" onClick={() => setSelectedLateEmployee(null)}>
          <div className="bg-white rounded-2xl sm:rounded-3xl shadow-xl w-full max-w-md overflow-hidden flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between p-4 sm:p-6 border-b border-slate-100">
              <div className="flex items-center gap-3 min-w-0">
                {selectedLateEmployee.profile_picture ? (
                  <img src={selectedLateEmployee.profile_picture} alt={selectedLateEmployee.full_name} className="w-10 h-10 rounded-full object-cover shadow-sm" />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-rose-50 flex items-center justify-center text-rose-600 font-bold text-sm shadow-sm">
                    {selectedLateEmployee.full_name?.charAt(0) || 'U'}
                  </div>
                )}
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-slate-800 truncate">{selectedLateEmployee.full_name}</h3>
                  <p className="text-xs text-slate-500 font-medium">{selectedLateEmployee.department} • {selectedLateEmployee.lateCount} Lates</p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => exportSingleEmployeeLatePDF(selectedLateEmployee)}
                  title="Export this employee's late history to PDF"
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-all shadow-xs active:scale-95 cursor-pointer"
                >
                  <Download size={13} className="shrink-0" />
                  <span className="hidden sm:inline">Export PDF</span>
                </button>
                <button onClick={() => setSelectedLateEmployee(null)} className="p-2 hover:bg-slate-100 rounded-full text-slate-400 transition-colors">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                </button>
              </div>
            </div>
            <div className="p-4 sm:p-6 max-h-[60vh] overflow-y-auto custom-scrollbar bg-slate-50/50">
              <div className="space-y-3">
                {selectedLateEmployee.lateDetails?.map((detail, idx) => (
                  <div key={idx} className="flex items-center justify-between bg-white p-3 rounded-xl border border-slate-100 shadow-sm">
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-rose-50 rounded-lg">
                        <Calendar size={16} className="text-rose-500" />
                      </div>
                      <div>
                        <p className="text-xs font-bold text-slate-800">{new Date(detail.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</p>
                        <p className="text-[10px] text-slate-500 font-medium mt-0.5 flex items-center gap-1">
                          <Clock3 size={10} /> In Time: {detail.inTime}
                        </p>
                      </div>
                    </div>
                    <span className="px-2 py-1 bg-rose-100 text-rose-700 text-[10px] font-bold rounded-md">
                      {detail.lateStr} Late
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// Sub-component for Top Stats
const StatCard = ({ title, value, icon: Icon, trend, trendUp, color }) => {
  const colorMap = {
    indigo: { text: 'text-indigo-600', bg: 'bg-indigo-50', ring: 'shadow-indigo-100' },
    emerald: { text: 'text-emerald-600', bg: 'bg-emerald-50', ring: 'shadow-emerald-100' },
    amber: { text: 'text-amber-600', bg: 'bg-amber-50', ring: 'shadow-amber-100' },
    rose: { text: 'text-rose-600', bg: 'bg-rose-50', ring: 'shadow-rose-100' },
  };

  const scheme = colorMap[color] || colorMap.indigo;

  return (
    <div className="bg-white p-2.5 sm:p-6 rounded-2xl sm:rounded-3xl shadow-md border border-slate-200 hover:shadow-lg hover:-translate-y-1 transition-all duration-300">
      <div className="flex justify-between items-start mb-3 sm:mb-4">
        <div className={`p-2 sm:p-3.5 rounded-xl sm:rounded-2xl ${scheme.bg} ${scheme.text} shadow-sm`}>
          <Icon size={18} className="sm:w-[22px] sm:h-[22px] stroke-[2.5px]" />
        </div>
        {trend && (
          <span className={`text-[10px] sm:text-[11px] font-bold px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-full flex items-center gap-0.5 sm:gap-1 ${trendUp ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'}`}>
            {trendUp ? <TrendingUp size={10} className="sm:w-[10px] sm:h-[10px]" /> : <TrendingUp size={10} className="sm:w-[10px] sm:h-[10px] rotate-180" />}
            {trend}
          </span>
        )}
      </div>
      <div>
        <h3 className="text-xl sm:text-3xl font-bold text-slate-800 tracking-tight">{value}</h3>
        <p className="text-xs sm:text-sm font-semibold text-slate-600 mt-0.5 sm:mt-1">{title}</p>
      </div>
    </div>
  );
};

export default Dashboard;