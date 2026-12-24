package com.back.nbe1214finalsour.domain.report.controller;

import com.back.nbe1214finalsour.domain.report.dto.ReportCreateRequest;
import com.back.nbe1214finalsour.domain.report.dto.ReportResponse;
import com.back.nbe1214finalsour.domain.report.service.ReportService;
import com.back.nbe1214finalsour.global.response.ApiResponse;
import com.back.nbe1214finalsour.global.security.AuthUser;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Positive;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@Tag(name = "회원 신고")
@RestController
@RequestMapping("/api/v1")
@RequiredArgsConstructor
public class ReportController {

    private final ReportService service;

    @Operation(summary = "회원 신고 접수")
    @PostMapping("/reports")
    @ResponseStatus(HttpStatus.CREATED)
    public ApiResponse<ReportResponse.Created> create(@AuthenticationPrincipal AuthUser user,
            @Valid @RequestBody ReportCreateRequest request) {
        return ApiResponse.ok(service.create(user.userId(), request));
    }

    @Operation(summary = "관리자 신고 목록 최신순 조회")
    @GetMapping("/admin/reports")
    public ApiResponse<ReportResponse.Page> list(
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size) {
        return ApiResponse.ok(service.list(page, size));
    }

    @Operation(summary = "관리자 신고 상세 조회")
    @GetMapping("/admin/reports/{reportId}")
    public ApiResponse<ReportResponse.Detail> detail(@PathVariable @Positive long reportId) {
        return ApiResponse.ok(service.detail(reportId));
    }
}
