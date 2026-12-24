package com.back.nbe1214finalsour.domain.report.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.back.nbe1214finalsour.domain.report.dto.ReportCreateRequest;
import com.back.nbe1214finalsour.domain.report.entity.Report;
import com.back.nbe1214finalsour.domain.report.entity.ReportReason;
import com.back.nbe1214finalsour.domain.report.repository.ReportRepository;
import com.back.nbe1214finalsour.domain.user.entity.UserStatus;
import com.back.nbe1214finalsour.domain.user.repository.UserRepository;
import com.back.nbe1214finalsour.global.exception.BusinessException;
import com.back.nbe1214finalsour.global.exception.ErrorCode;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.test.util.ReflectionTestUtils;

class ReportServiceTest {
    private final ReportRepository reports = mock(ReportRepository.class);
    private final UserRepository users = mock(UserRepository.class);
    private final ReportService service = new ReportService(reports, users);
    private final ReportCreateRequest request = new ReportCreateRequest(2L, ReportReason.SPAM, "  도배  ");

    private Report savedReport() {
        Report report = new Report(1L, 2L, ReportReason.SPAM, "도배");
        ReflectionTestUtils.setField(report, "id", 9L);
        return report;
    }

    @Test
    void savesReportForActiveMember() {
        when(users.existsByIdAndStatusAndDeletedAtIsNull(1L, UserStatus.ACTIVE)).thenReturn(true);
        when(users.existsByIdAndDeletedAtIsNull(2L)).thenReturn(true);
        when(reports.save(any(Report.class))).thenReturn(savedReport());
        assertEquals(9L, service.create(1L, request).reportId());
        var captor = ArgumentCaptor.forClass(Report.class);
        verify(reports).save(captor.capture());
        Report report = captor.getValue();
        assertEquals(1L, report.getReporterId());
        assertEquals(2L, report.getReportedUserId());
        assertEquals(ReportReason.SPAM, report.getReason());
        assertEquals("도배", report.getDescription());
    }

    @Test
    void rejectsSelfReport() {
        var error = assertThrows(BusinessException.class, () -> service.create(2L, request));
        assertEquals(ErrorCode.REPORT_SELF, error.getErrorCode());
        verifyNoInteractions(users, reports);
    }

    @Test
    void rejectsInactiveReporter() {
        var error = assertThrows(BusinessException.class, () -> service.create(1L, request));
        assertEquals(ErrorCode.COMMON_FORBIDDEN, error.getErrorCode());
        verifyNoInteractions(reports);
    }

    @Test
    void rejectsMissingOrWithdrawnTarget() {
        when(users.existsByIdAndStatusAndDeletedAtIsNull(1L, UserStatus.ACTIVE)).thenReturn(true);
        var error = assertThrows(BusinessException.class, () -> service.create(1L, request));
        assertEquals(ErrorCode.USER_NOT_FOUND, error.getErrorCode());
        verifyNoInteractions(reports);
    }

    @Test
    void listsNewestFirstWithPageMetadata() {
        var page = PageRequest.of(0, 1, Sort.by(Sort.Direction.DESC, "createdAt", "id"));
        when(reports.findAll(page)).thenReturn(new PageImpl<>(List.of(savedReport()), page, 2));
        var result = service.list(0, 1);
        assertEquals(9L, result.items().getFirst().reportId());
        assertEquals(2L, result.totalCount());
        assertTrue(result.hasNext());
    }

    @Test
    void returnsEmptyPage() {
        var page = PageRequest.of(0, 20, Sort.by(Sort.Direction.DESC, "createdAt", "id"));
        when(reports.findAll(page)).thenReturn(Page.empty(page));
        var result = service.list(0, 20);
        assertTrue(result.items().isEmpty());
        assertEquals(0L, result.totalCount());
        assertFalse(result.hasNext());
    }

    @Test
    void rejectsOffsetOutsideJpaRange() {
        var error = assertThrows(BusinessException.class, () -> service.list(Integer.MAX_VALUE, 20));
        assertEquals(ErrorCode.COMMON_INVALID_INPUT, error.getErrorCode());
        verifyNoInteractions(reports);
    }

    @Test
    void returnsDetailWithDescription() {
        when(reports.findById(9L)).thenReturn(Optional.of(savedReport()));
        var detail = service.detail(9L);
        assertEquals(9L, detail.reportId());
        assertEquals("도배", detail.description());
        assertEquals(ReportReason.SPAM, detail.reason());
    }

    @Test
    void missingReportReturnsDomainError() {
        var error = assertThrows(BusinessException.class, () -> service.detail(123L));
        assertEquals(ErrorCode.REPORT_NOT_FOUND, error.getErrorCode());
    }
}
