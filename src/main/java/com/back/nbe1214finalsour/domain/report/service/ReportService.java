package com.back.nbe1214finalsour.domain.report.service;

import com.back.nbe1214finalsour.domain.report.dto.ReportCreateRequest;
import com.back.nbe1214finalsour.domain.report.dto.ReportResponse;
import com.back.nbe1214finalsour.domain.report.entity.Report;
import com.back.nbe1214finalsour.domain.report.repository.ReportRepository;
import com.back.nbe1214finalsour.domain.user.entity.UserStatus;
import com.back.nbe1214finalsour.domain.user.repository.UserRepository;
import com.back.nbe1214finalsour.global.exception.BusinessException;
import com.back.nbe1214finalsour.global.exception.ErrorCode;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class ReportService {

    private final ReportRepository reports;
    private final UserRepository users;

    @Transactional
    public ReportResponse.Created create(long reporterId, ReportCreateRequest request) {
        long targetId = request.reportedUserId();
        if (reporterId == targetId) {
            throw new BusinessException(ErrorCode.REPORT_SELF);
        }
        if (!users.existsByIdAndStatusAndDeletedAtIsNull(reporterId, UserStatus.ACTIVE)) {
            throw new BusinessException(ErrorCode.COMMON_FORBIDDEN);
        }
        if (!users.existsByIdAndDeletedAtIsNull(targetId)) {
            throw new BusinessException(ErrorCode.USER_NOT_FOUND);
        }
        Report saved = reports.save(new Report(reporterId, targetId, request.reason(), request.description()));
        return new ReportResponse.Created(saved.getId());
    }

    public ReportResponse.Page list(int page, int size) {
        if ((long) page * size > Integer.MAX_VALUE) {
            throw new BusinessException(ErrorCode.COMMON_INVALID_INPUT);
        }
        var pageable = PageRequest.of(page, size, Sort.by(Sort.Direction.DESC, "createdAt", "id"));
        var result = reports.findAll(pageable).map(report -> new ReportResponse.Item(
                report.getId(), report.getReporterId(), report.getReportedUserId(),
                report.getReason(), report.getCreatedAt()));
        return new ReportResponse.Page(result.getContent(), result.getNumber(), result.getSize(),
                result.getTotalElements(), result.hasNext());
    }

    public ReportResponse.Detail detail(long id) {
        Report report = reports.findById(id).orElseThrow(() -> new BusinessException(ErrorCode.REPORT_NOT_FOUND));
        return new ReportResponse.Detail(report.getId(), report.getReporterId(), report.getReportedUserId(),
                report.getReason(), report.getDescription(), report.getCreatedAt());
    }
}
