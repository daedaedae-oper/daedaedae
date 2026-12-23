package com.back.nbe1214finalsour.domain.report.dto;

import com.back.nbe1214finalsour.domain.report.entity.ReportReason;
import java.time.OffsetDateTime;
import java.util.List;

public final class ReportResponse {
    private ReportResponse() {}

    public record Created(long reportId) {}

    public record Item(long reportId, long reporterId, long reportedUserId,
                       ReportReason reason, OffsetDateTime createdAt) {}

    public record Detail(long reportId, long reporterId, long reportedUserId,
                         ReportReason reason, String description, OffsetDateTime createdAt) {}

    public record Page(List<Item> items, int page, int size, long totalCount, boolean hasNext) {}
}
